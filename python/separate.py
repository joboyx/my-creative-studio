"""Stems of a music file with Demucs, for `mycs run audio.separate`.

Run it through uv, so nothing is installed globally:

    uv run --no-project --python 3.12 --with demucs==<pinned> --with soundfile==<pinned> \
        python python/separate.py <media> --out-dir <folder> [--model htdemucs] [--device mps]

It writes one 16-bit WAV per stem of the model (htdemucs: drums.wav, bass.wav, other.wav,
vocals.wav) at 44.1 kHz stereo into --out-dir, and device.json with the torch device it used (the
asked GPU, or the CPU with the reason when torch cannot use it or it fails). The media is decoded
by ffmpeg (on PATH), so any format ffmpeg reads works and torchaudio's file backends are not
needed. Messages for the user (the model download, the device) go to stderr; stdout stays empty.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys

RATE = 44100


def main() -> None:
    parser = argparse.ArgumentParser(description="Split a music file into stems.")
    parser.add_argument("media", help="the audio or video file")
    parser.add_argument("--out-dir", required=True, help="the folder for the stem WAV files")
    parser.add_argument("--model", default="htdemucs", help="the Demucs model (default: htdemucs)")
    parser.add_argument(
        "--device", default="cpu", choices=["cpu", "mps", "cuda"],
        help="the torch device; an unusable GPU falls back to the CPU (default: cpu)",
    )
    args = parser.parse_args()

    import numpy as np
    import soundfile
    import torch
    from demucs.apply import apply_model
    from demucs.pretrained import get_model

    print(
        f"audio.separate: loading the Demucs model {args.model} (downloaded once, about 80 MB)",
        file=sys.stderr,
        flush=True,
    )
    model = get_model(args.model)
    model.eval()
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", args.media, "-map", "0:a:0", "-ac", "2", "-ar",
         str(model.samplerate), "-f", "f32le", "-"],
        capture_output=True,
        check=True,
    ).stdout
    audio = np.frombuffer(raw, dtype=np.float32).reshape(-1, 2).T.copy()
    wav = torch.from_numpy(audio)
    # Demucs works on the mix scaled to unit variance, as its own command line does.
    ref = wav.mean(0)
    mean, std = ref.mean(), ref.std() + 1e-8
    device, reason = usable_device(torch, args.device)
    print(f"audio.separate: separating on {device}", file=sys.stderr, flush=True)
    try:
        sources = separate(apply_model, torch, model, (wav - mean) / std, device)
    except RuntimeError as error:
        if device == "cpu":
            raise
        # A GPU backend can lack an operation the model needs: the CPU always has it.
        reason = f"{device} failed ({str(error).splitlines()[0][:160]}), so the CPU ran it"
        device = "cpu"
        sources = separate(apply_model, torch, model, (wav - mean) / std, device)
    sources = sources * std + mean
    os.makedirs(args.out_dir, exist_ok=True)
    with open(os.path.join(args.out_dir, "device.json"), "w", encoding="utf-8") as out:
        json.dump({"asked": args.device, "used": device, **({"reason": reason} if reason else {})}, out)
    for name, source in zip(model.sources, sources):
        data = source.numpy().T
        soundfile.write(os.path.join(args.out_dir, f"{name}.wav"), data, model.samplerate,
                        subtype="PCM_16")


def usable_device(torch, asked: str) -> tuple[str, str]:
    """The asked device when torch can use it, else the CPU with the reason."""
    if asked == "cuda" and not torch.cuda.is_available():
        return "cpu", "torch finds no CUDA device"
    if asked == "mps" and not torch.backends.mps.is_available():
        return "cpu", "torch finds no Apple GPU (mps)"
    return asked, ""


def separate(apply_model, torch, model, mix, device: str):
    """The stems of the scaled mix on one device, back on the CPU."""
    with torch.no_grad():
        return apply_model(
            model, mix[None], device=device, split=True, overlap=0.25, progress=False,
        )[0].cpu()


if __name__ == "__main__":
    main()
