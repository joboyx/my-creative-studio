# Adapted from OpenMontage tools/analysis/transcriber.py (AGPL-3.0); modified: CPU and int8 only,
# no diarization, a download notice before the first model download, and the my-creative-studio
# transcript JSON written to a file.
"""Speech to text with word times, for `mycs run speech.transcribe`.

Run it through uv, so nothing is installed globally:

    uv run --no-project --python 3.12 --with faster-whisper==<pinned> \
        python python/transcribe.py <media> --out <transcript.json> [--model small] [--language en]

It writes one JSON object to --out:
{language, duration_s, segments: [{start, end, text, words: [{start, end, word, prob}]}]}.
Messages for the user (the model download) go to stderr; stdout stays empty.
"""

from __future__ import annotations

import argparse
import json
import sys


def main() -> None:
    parser = argparse.ArgumentParser(description="Transcribe the speech of an audio or video file.")
    parser.add_argument("media", help="the audio or video file")
    parser.add_argument("--out", required=True, help="the transcript JSON file to write")
    parser.add_argument("--model", default="small", help="the faster-whisper model (default: small)")
    parser.add_argument("--language", help="the language code, such as en; detected when not given")
    args = parser.parse_args()

    from faster_whisper import WhisperModel

    model = WhisperModel(model_path(args.model), device="cpu", compute_type="int8")
    segments, info = model.transcribe(
        args.media,
        language=args.language,
        word_timestamps=True,
        vad_filter=True,
    )
    # faster-whisper decodes lazily: the list drains the generator, which does the work.
    transcript = {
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
    with open(args.out, "w", encoding="utf-8") as out:
        json.dump(transcript, out, ensure_ascii=False)


def model_path(name: str) -> str:
    """Returns the local folder of a model. A model that is not in the Hugging Face cache yet is
    downloaded, after a notice on stderr that names the model and its download size."""
    from faster_whisper.utils import download_model

    try:
        return download_model(name, local_files_only=True)
    except Exception:
        # Not in the cache (huggingface_hub raises its own error types): download it below.
        pass
    print(
        f"speech.transcribe: downloading the faster-whisper model {name} "
        f"({download_size(name)}) once; later runs use the Hugging Face cache",
        file=sys.stderr,
        flush=True,
    )
    return download_model(name)


def download_size(name: str) -> str:
    """The size of the model repository on Hugging Face, such as `484 MB`."""
    from faster_whisper.utils import _MODELS
    from huggingface_hub import HfApi

    repo = _MODELS.get(name, name)
    info = HfApi().model_info(repo, files_metadata=True)
    size = sum(sibling.size or 0 for sibling in info.siblings or [])
    return f"{size / 1e9:.1f} GB" if size >= 1e9 else f"{size / 1e6:.0f} MB"


if __name__ == "__main__":
    main()
