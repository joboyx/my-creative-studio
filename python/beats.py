# Adapted from OpenMontage .agents/skills/music-to-video/scripts/analyze-beatgrid.py (AGPL-3.0);
# modified: only the tempo, the beat grid and the downbeat phase (kick energy per bar phase), plus
# the onset strength at each beat, written as the my-creative-studio beats JSON.
"""Beat and downbeat times and the tempo of a music file, for `mycs run audio.beats`.

Run it through uv, so nothing is installed globally:

    uv run --no-project --python 3.12 --with librosa==<pinned> \
        python python/beats.py <media> --out <beats.json> [--beats-per-bar 4]

It writes one JSON object to --out:
{tempo_bpm, beats_per_bar, duration_s, beats: [s], downbeats: [s], strength: [0..1 per beat]}.
The media is decoded by ffmpeg (on PATH) to mono 22050 Hz; stdout stays empty.
"""

from __future__ import annotations

import argparse
import json
import subprocess

SR = 22050
HOP = 512


def main() -> None:
    parser = argparse.ArgumentParser(description="Find the beats and downbeats of a music file.")
    parser.add_argument("media", help="the audio or video file")
    parser.add_argument("--out", required=True, help="the beats JSON file to write")
    parser.add_argument("--beats-per-bar", type=int, default=4, help="beats in one bar (default 4)")
    args = parser.parse_args()

    import librosa
    import numpy as np

    y = decode(args.media, np)
    duration = len(y) / SR
    onset = librosa.onset.onset_strength(y=y, sr=SR, hop_length=HOP)
    tempo, frames = librosa.beat.beat_track(onset_envelope=onset, sr=SR, hop_length=HOP)
    beats = librosa.frames_to_time(frames, sr=SR, hop_length=HOP)
    phase = downbeat_phase(y, frames, args.beats_per_bar, librosa, np)
    peak = float(onset.max()) if onset.size else 0.0
    strength = [
        round(float(onset[min(int(f), onset.size - 1)]) / peak, 3) if peak > 0 else 0.0
        for f in frames
    ]
    result = {
        "tempo_bpm": round(float(np.atleast_1d(tempo)[0]), 2),
        "beats_per_bar": args.beats_per_bar,
        "duration_s": round(duration, 3),
        "beats": [round(float(t), 3) for t in beats],
        "downbeats": [
            round(float(t), 3)
            for i, t in enumerate(beats)
            if (i - phase) % args.beats_per_bar == 0
        ],
        "strength": strength,
    }
    with open(args.out, "w", encoding="utf-8") as out:
        json.dump(result, out)


def decode(path: str, np):
    """Decodes any file ffmpeg reads to mono float32 at SR."""
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", path, "-map", "0:a:0", "-ac", "1", "-ar", str(SR),
         "-f", "f32le", "-"],
        capture_output=True,
        check=True,
    ).stdout
    return np.frombuffer(raw, dtype=np.float32).copy()


def downbeat_phase(y, frames, beats_per_bar: int, librosa, np) -> int:
    """The bar phase whose beats carry the most low-band (kick) energy: the first beat of a bar
    is usually the one with the kick."""
    if len(frames) == 0:
        return 0
    spectrum = np.abs(librosa.stft(y, hop_length=HOP)) ** 2
    freqs = librosa.fft_frequencies(sr=SR)
    low = spectrum[freqs < 150].sum(axis=0)
    kick = low / (spectrum.sum(axis=0) + 1e-9)
    best, best_score = 0, -1.0
    for phase in range(beats_per_bar):
        picked = [min(int(f), kick.size - 1) for i, f in enumerate(frames)
                  if (i - phase) % beats_per_bar == 0]
        score = float(np.sum(kick[picked])) if picked else 0.0
        if score > best_score:
            best, best_score = phase, score
    return best


if __name__ == "__main__":
    main()
