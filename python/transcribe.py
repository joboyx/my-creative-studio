# Adapted from OpenMontage tools/analysis/transcriber.py (AGPL-3.0); modified: no diarization, a
# download notice before the first model download, an MLX Whisper path on the Apple GPU and a
# CUDA path on NVIDIA (both fall back to the CPU), and the my-creative-studio transcript JSON
# written to a file.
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

It writes one JSON object to --out:
{language, duration_s, segments: [{start, end, text, words: [{start, end, word, prob}]}]}
and one to --engine-out: {backend, device, model, reason?}.
Messages for the user (a model download) go to stderr; stdout stays empty.
"""

from __future__ import annotations

import argparse
import json
import sys

SAMPLE_RATE = 16000
HALLUCINATION_SILENCE_S = 2.0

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
    segments, info = model.transcribe(media, language=language, word_timestamps=True, vad_filter=True)
    # faster-whisper decodes lazily: the list drains the generator, which does the work.
    return {
        "language": info.language,
        "duration_s": round(info.duration, 3),
        "segments": [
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
        ],
    }


def mlx_transcribe(media: str, model_name: str, language: str | None) -> dict:
    import mlx.core as mx

    if not mx.metal.is_available():
        raise DeviceUnavailable("MLX finds no Metal GPU")
    if model_name not in MLX_MODELS:
        raise SystemExit(f"no MLX Whisper model {model_name}; use one of: {', '.join(MLX_MODELS)}")
    import mlx_whisper
    import numpy as np
    from faster_whisper.audio import decode_audio
    from faster_whisper.vad import SpeechTimestampsMap, VadOptions, collect_chunks, get_speech_timestamps

    path = mlx_model_path(MLX_MODELS[model_name])
    audio = decode_audio(media, sampling_rate=SAMPLE_RATE)
    duration = round(audio.shape[0] / SAMPLE_RATE, 3)
    chunks = get_speech_timestamps(audio, VadOptions())
    if not chunks:
        # No speech: only the language is needed, from the first 30 s.
        found = language or mlx_whisper.transcribe(audio[: 30 * SAMPLE_RATE], path_or_hf_repo=path)["language"]
        return {"language": found, "duration_s": duration, "segments": []}
    speech = np.concatenate(collect_chunks(audio, chunks, sampling_rate=SAMPLE_RATE)[0])
    result = mlx_whisper.transcribe(
        speech,
        path_or_hf_repo=path,
        language=language,
        word_timestamps=True,
        # Skips text over silences longer than 2 s inside a window: without it the turbo model
        # repeats a phrase over applause (measured on a 30-minute talk).
        hallucination_silence_threshold=HALLUCINATION_SILENCE_S,
        verbose=None,
    )
    # The times of the speech-only audio, mapped back to the source (as faster-whisper does).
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
        end = words[-1]["end"] if words else round(times.get_original_time(segment["end"], is_end=True), 3)
        segments.append({"start": start, "end": end, "text": text, "words": words})
    return {"language": result["language"], "duration_s": duration, "segments": segments}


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
