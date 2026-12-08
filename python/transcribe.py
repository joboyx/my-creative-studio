# Adapted from OpenMontage tools/analysis/transcriber.py (AGPL-3.0); modified: no diarization, a
# download notice before the first model download, an MLX Whisper path on the Apple GPU and a
# CUDA path on NVIDIA (both fall back to the CPU), long sources read and transcribed in windows,
# and the my-creative-studio transcript JSON written to a file.
"""Speech to text with word times, for `mycs run speech.transcribe`.

Run it through uv, so nothing is installed globally:

    uv run --no-project --python 3.12 --with faster-whisper==<pinned> [--with mlx-whisper==<pinned>] \
        python python/transcribe.py <media> --out <transcript.json> --engine-out <engine.json> \
        [--device cpu|cuda|mps] [--model auto] [--language en]

Devices:
- `mps`: MLX Whisper on the Apple GPU. The speech is found first with the Silero voice activity
  detection of faster-whisper (the same one the CPU path uses), only the speech is transcribed,
  and the word times are mapped back to the source, so music and applause give no invented text.
- `cuda`: faster-whisper on an NVIDIA GPU (float16).
- `cpu`: faster-whisper on the CPU (int8).
A GPU path that cannot start (no Metal device, no CUDA device or library) falls back to the CPU;
the engine file says why.

Long audio: both paths read and transcribe the source in windows of about WINDOW_S, so memory does
not grow with the length of the source. Each window is decoded from the file on its own, and it ends
in the longest pause near its nominal end, so no word is cut in two and no word is in two windows.
The language found in the first window with speech (or the given one) is used for every later
window.

It writes one JSON object to --out:
{language, duration_s, segments: [{start, end, text, words: [{start, end, word, prob}]}]}
and one to --engine-out: {backend, device, model, reason?}.
Messages for the user (a model download) go to stderr; stdout stays empty.
"""

from __future__ import annotations

import argparse
import json
import sys
from typing import Callable

SAMPLE_RATE = 16000
HALLUCINATION_SILENCE_S = 2.0

# The nominal length of one window. 30 minutes of 16 kHz float32 audio is 115 MB; the model and the
# mel spectrogram of one window stay the same size for any length of source.
WINDOW_S = 30 * 60
# A window ends in the longest pause found within this many seconds before or after its nominal end.
CUT_SEARCH_S = 60
# A seek decodes from this much before the window start, so the decoder has settled at the start.
SEEK_PREROLL_S = 1.0
# The source samples resampled at a time, as in faster-whisper's `decode_audio`.
DECODE_GROUP = 500000
# The GPU buffers MLX keeps after use, to use again. Its default keeps up to the memory limit of
# the machine: on a 20-minute source the cache held 5.2 GB next to a 2.9 GB working set.
MLX_CACHE_BYTES = 256 * 1024 * 1024

# The model each device uses with `--model auto`: the large-v3-turbo class on a GPU (more exact,
# and faster there than small on the CPU), small on the CPU.
AUTO_MODEL = {"mps": "large-v3-turbo", "cuda": "large-v3-turbo", "cpu": "small"}

# The MLX conversions of the Whisper models on Hugging Face.
MLX_MODELS = {
    "tiny": "mlx-community/whisper-tiny-mlx",
    "base": "mlx-community/whisper-base-mlx",
    "small": "mlx-community/whisper-small-mlx",
    "medium": "mlx-community/whisper-medium-mlx",
    "large-v3": "mlx-community/whisper-large-v3-mlx",
    "large-v3-turbo": "mlx-community/whisper-large-v3-turbo",
}


class DeviceUnavailable(Exception):
    """The asked device cannot run the model on this machine; the CPU runs it instead."""


def main() -> None:
    parser = argparse.ArgumentParser(description="Transcribe the speech of an audio or video file.")
    parser.add_argument("media", help="the audio or video file")
    parser.add_argument("--out", required=True, help="the transcript JSON file to write")
    parser.add_argument("--engine-out", required=True, help="the JSON file that names the backend used")
    parser.add_argument("--device", choices=["cpu", "cuda", "mps"], default="cpu")
    parser.add_argument("--model", default="auto", help="auto, tiny, base, small, medium, large-v3 or large-v3-turbo")
    parser.add_argument("--language", help="the language code, such as en; detected when not given")
    args = parser.parse_args()

    device = args.device
    reason = None
    transcript = None
    backend = ""
    if device == "mps":
        try:
            model = pick_model(args.model, "mps")
            transcript = mlx_transcribe(args.media, model, args.language)
            backend = "mlx-whisper"
        except DeviceUnavailable as unavailable:
            device, reason = "cpu", str(unavailable)
    if device == "cuda":
        try:
            model = pick_model(args.model, "cuda")
            transcript = faster_transcribe(args.media, model, args.language, "cuda", "float16")
            backend = "faster-whisper"
        except DeviceUnavailable as unavailable:
            device, reason = "cpu", str(unavailable)
    if transcript is None:
        model = pick_model(args.model, "cpu")
        transcript = faster_transcribe(args.media, model, args.language, "cpu", "int8")
        backend = "faster-whisper"

    with open(args.out, "w", encoding="utf-8") as out:
        json.dump(transcript, out, ensure_ascii=False)
    engine = {"backend": backend, "device": device, "model": model}
    if reason is not None:
        engine["reason"] = reason
        print(f"speech.transcribe: {reason}; ran on the CPU", file=sys.stderr, flush=True)
    with open(args.engine_out, "w", encoding="utf-8") as out:
        json.dump(engine, out)


def pick_model(name: str, device: str) -> str:
    return AUTO_MODEL[device] if name == "auto" else name


def faster_transcribe(media: str, model_name: str, language: str | None, device: str, compute: str) -> dict:
    from faster_whisper import WhisperModel

    path = model_path(model_name)
    if device == "cuda":
        import ctranslate2

        if ctranslate2.get_cuda_device_count() == 0:
            raise DeviceUnavailable("CTranslate2 finds no CUDA device")
        try:
            model = WhisperModel(path, device=device, compute_type=compute)
        except (RuntimeError, ValueError) as error:
            # A missing CUDA library (cuBLAS, cuDNN) shows when the model loads.
            raise DeviceUnavailable(f"faster-whisper cannot use CUDA: {error}") from error
    else:
        model = WhisperModel(path, device=device, compute_type=compute)

    def transcribe_window(audio, window_language: str | None) -> tuple[str, list[dict]]:
        segments, info = model.transcribe(
            audio, language=window_language, word_timestamps=True, vad_filter=True
        )
        # faster-whisper decodes lazily: the list drains the generator, which does the work.
        return info.language, [
            {
                "start": round(segment.start, 3),
                "end": round(segment.end, 3),
                "text": segment.text.strip(),
                "words": [
                    {
                        "start": round(word.start, 3),
                        "end": round(word.end, 3),
                        "word": word.word.strip(),
                        "prob": round(word.probability, 3),
                    }
                    for word in segment.words or []
                ],
            }
            for segment in segments
        ]

    return transcribe_in_windows(media, language, transcribe_window)


def mlx_transcribe(media: str, model_name: str, language: str | None) -> dict:
    import mlx.core as mx

    if not mx.metal.is_available():
        raise DeviceUnavailable("MLX finds no Metal GPU")
    if model_name not in MLX_MODELS:
        raise SystemExit(f"no MLX Whisper model {model_name}; use one of: {', '.join(MLX_MODELS)}")
    mx.set_cache_limit(MLX_CACHE_BYTES)
    import mlx_whisper
    import numpy as np
    from faster_whisper.vad import SpeechTimestampsMap, VadOptions, get_speech_timestamps

    path = mlx_model_path(MLX_MODELS[model_name])

    def transcribe_window(audio, window_language: str | None) -> tuple[str, list[dict]]:
        chunks = get_speech_timestamps(audio, VadOptions())
        if not chunks:
            # No speech: only the language is needed, from the first 30 s.
            found = window_language or mlx_whisper.transcribe(
                audio[: 30 * SAMPLE_RATE], path_or_hf_repo=path
            )["language"]
            return found, []
        # One copy of the speech. faster-whisper's `collect_chunks` gives the same samples, but it
        # grows its array one chunk at a time: the copies held 2.2 GB on a 30-minute window.
        speech = np.concatenate([audio[chunk["start"] : chunk["end"]] for chunk in chunks])
        result = mlx_whisper.transcribe(
            speech,
            path_or_hf_repo=path,
            language=window_language,
            word_timestamps=True,
            # Skips text over silences longer than 2 s inside a window: without it the turbo model
            # repeats a phrase over applause (measured on a 30-minute talk).
            hallucination_silence_threshold=HALLUCINATION_SILENCE_S,
            verbose=None,
        )
        # The times of the speech-only audio, mapped back to the window (as faster-whisper does).
        times = SpeechTimestampsMap(chunks, SAMPLE_RATE)
        segments = []
        for segment in result["segments"]:
            text = segment["text"].strip()
            words = []
            for word in segment.get("words", []):
                chunk = times.get_chunk_index((word["start"] + word["end"]) / 2)
                words.append(
                    {
                        "start": round(times.get_original_time(word["start"], chunk), 3),
                        "end": round(times.get_original_time(word["end"], chunk), 3),
                        "word": word["word"].strip(),
                        "prob": round(min(1.0, max(0.0, float(word["probability"]))), 3),
                    }
                )
            if not text and not words:
                continue
            start = words[0]["start"] if words else round(times.get_original_time(segment["start"]), 3)
            end = (
                words[-1]["end"] if words else round(times.get_original_time(segment["end"], is_end=True), 3)
            )
            segments.append({"start": start, "end": end, "text": text, "words": words})
        return result["language"], segments

    return transcribe_in_windows(media, language, transcribe_window)


# A function that transcribes the 16 kHz mono audio of one window, in the given language or a
# detected one, and returns the language and the segments, with times from the window start.
WindowTranscriber = Callable[..., "tuple[str, list[dict]]"]


def transcribe_in_windows(media: str, language: str | None, transcribe_window: WindowTranscriber) -> dict:
    """Transcribes the media one window at a time, so memory holds one window, never the whole
    source. Every window but the last ends in a pause near WINDOW_S (`window_cut`), so a word is
    never cut in two or read twice. The language of the first window with speech (or the given
    language) is passed to every later window. A source shorter than one window is one window."""
    window = WINDOW_S * SAMPLE_RATE
    read = (WINDOW_S + CUT_SEARCH_S) * SAMPLE_RATE
    first_time = first_audio_time(media)
    start = 0
    locked = language
    reported = None
    segments: list[dict] = []
    while True:
        audio = read_audio(media, start, read, first_time)
        last = len(audio) < read
        if not last:
            audio = audio[: window_cut(audio, window)]
        window_language, window_segments = transcribe_window(audio, locked)
        reported = reported or window_language
        if locked is None and window_segments:
            locked = window_language
        segments.extend(shift_segments(window_segments, start / SAMPLE_RATE))
        start += len(audio)
        if last:
            break
    return {"language": locked or reported, "duration_s": round(start / SAMPLE_RATE, 3), "segments": segments}


def window_cut(audio, window: int) -> int:
    """The sample where a full window ends: the middle of the longest pause within CUT_SEARCH_S of
    `window`, found by voice activity detection that keeps every pause (no padding, no minimum
    length). With no pause at all in that span (music or noise without a break), the window ends at
    `window`."""
    from faster_whisper.vad import VadOptions, get_speech_timestamps

    span_start = window - CUT_SEARCH_S * SAMPLE_RATE
    span = audio[span_start:]
    chunks = get_speech_timestamps(span, VadOptions(min_silence_duration_ms=0, speech_pad_ms=0))
    cut = pick_cut(chunks, len(span))
    return window if cut is None else span_start + cut


def pick_cut(chunks: list[dict], length: int) -> int | None:
    """The middle of the longest stretch without speech in a span of `length` samples, given its
    speech chunks (`start` and `end` samples, in order), or None when speech fills the span. The
    stretches before the first chunk and after the last one count too. Of two stretches of the same
    length, the earlier one wins."""
    best = None
    reached = 0
    for chunk in [*chunks, {"start": length, "end": length}]:
        gap = (reached, min(chunk["start"], length))
        if gap[1] > gap[0] and (best is None or gap[1] - gap[0] > best[1] - best[0]):
            best = gap
        reached = max(reached, chunk["end"])
    return None if best is None else (best[0] + best[1]) // 2


def shift_segments(segments: list[dict], offset_s: float) -> list[dict]:
    """The segments with every segment and word time moved later by `offset_s`, rounded to ms."""
    return [
        {
            **segment,
            "start": round(segment["start"] + offset_s, 3),
            "end": round(segment["end"] + offset_s, 3),
            "words": [
                {**word, "start": round(word["start"] + offset_s, 3), "end": round(word["end"] + offset_s, 3)}
                for word in segment["words"]
            ],
        }
        for segment in segments
    ]


def first_audio_time(media: str) -> float:
    """The time of the first decoded audio frame: sample 0 of the source in `read_audio`."""
    import av

    with av.open(media, mode="r", metadata_errors="ignore") as container:
        for frame in container.decode(audio=0):
            return float(frame.time or 0.0)
    return 0.0


def read_audio(media: str, start: int, count: int, first_time: float):
    """Up to `count` samples of the source from sample `start`, as 16 kHz mono float32. It decodes
    as faster-whisper's `decode_audio` does (damaged frames skipped, frame times cleared, frames
    resampled in groups of DECODE_GROUP samples), so the first window has the same samples. A later
    window seeks in the file and decodes only from SEEK_PREROLL_S before it, so the whole source is
    never in memory."""
    import av
    import numpy as np

    resampler = av.audio.resampler.AudioResampler(format="s16", layout="mono", rate=SAMPLE_RATE)
    fifo = av.audio.fifo.AudioFifo()
    pieces = []
    have = 0
    origin = 0 if start == 0 else None

    def resample(group) -> None:
        nonlocal have
        for out in resampler.resample(group):
            piece = out.to_ndarray().reshape(-1)
            pieces.append(piece)
            have += len(piece)

    with av.open(media, mode="r", metadata_errors="ignore") as container:
        stream = container.streams.audio[0]
        if start > 0:
            seek_s = first_time + max(0.0, start / SAMPLE_RATE - SEEK_PREROLL_S)
            container.seek(int(seek_s / stream.time_base), stream=stream)
        frames = container.decode(stream)
        while origin is None or origin + have < start + count:
            try:
                frame = next(frames)
            except StopIteration:
                if fifo.samples > 0:
                    resample(fifo.read())
                resample(None)
                break
            except av.error.InvalidDataError:
                # A damaged frame is skipped, as `decode_audio` does.
                continue
            if origin is None:
                origin = round((frame.time - first_time) * SAMPLE_RATE)
            frame.pts = None
            fifo.write(frame)
            if fifo.samples >= DECODE_GROUP:
                resample(fifo.read())
    if origin is None:
        return np.zeros(0, dtype=np.float32)
    audio = np.concatenate(pieces) if pieces else np.zeros(0, dtype=np.int16)
    audio = audio[start - origin : start - origin + count]
    return audio.astype(np.float32) / 32768.0


def mlx_model_path(repo: str) -> str:
    """The local folder of an MLX model, downloaded once after a notice on stderr."""
    from huggingface_hub import snapshot_download

    try:
        return snapshot_download(repo, local_files_only=True)
    except Exception:
        # Not in the cache (huggingface_hub raises its own error types): download it below.
        pass
    print(
        f"speech.transcribe: downloading the MLX Whisper model {repo} ({repo_size(repo)}) once; "
        "later runs use the Hugging Face cache",
        file=sys.stderr,
        flush=True,
    )
    return snapshot_download(repo)


def model_path(name: str) -> str:
    """Returns the local folder of a faster-whisper model. A model that is not in the Hugging Face
    cache yet is downloaded, after a notice on stderr that names the model and its download size."""
    from faster_whisper.utils import _MODELS, download_model

    try:
        return download_model(name, local_files_only=True)
    except Exception:
        # Not in the cache (huggingface_hub raises its own error types): download it below.
        pass
    print(
        f"speech.transcribe: downloading the faster-whisper model {name} "
        f"({repo_size(_MODELS.get(name, name))}) once; later runs use the Hugging Face cache",
        file=sys.stderr,
        flush=True,
    )
    return download_model(name)


def repo_size(repo: str) -> str:
    """The size of a model repository on Hugging Face, such as `484 MB`."""
    from huggingface_hub import HfApi

    info = HfApi().model_info(repo, files_metadata=True)
    size = sum(sibling.size or 0 for sibling in info.siblings or [])
    return f"{size / 1e9:.1f} GB" if size >= 1e9 else f"{size / 1e6:.0f} MB"


if __name__ == "__main__":
    main()
