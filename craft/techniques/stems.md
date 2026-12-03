---
id: techniques/stems
kind: technique
title: Stems
verified: 2026-12-03
sources:
  - https://github.com/facebookresearch/demucs
  - mycs src/tools/audio/separate.ts
---

# Stems

Split a mixed track into vocals, drums, bass and other, to take the singing out of a bed, pull a voice off its music, or find the beat in a busy mix.

## Use

- `mycs run audio.separate --source <music> --stem accompaniment` gives the music without vocals: a bed for a voice-over that does not fight it.
- `--stem vocals` gives the voice alone: clean it with `audio.clean`, dub it with `speech.dub`, or re-mix it over new music.
- `--stem drums` gives the cleanest beats for `audio.beats`.
- The first run separates all four stems and keeps them in the studio home's cache (`cache/stems/`); a run for another stem of the same file takes about a second. The very first run also downloads the packages (about 1 GB) and the model (80 MB).
- `--device auto` (the default) runs the model on an NVIDIA GPU (`cuda`) or an Apple Silicon GPU (`mps`) when there is one, else on the CPU; `mycs doctor` shows which. The device used is `settings.device` of the asset. A GPU that torch cannot use, or that fails on the model, falls back to the CPU and `settings.device_note` says why.
- Measured on an Apple Silicon laptop, a 40 s music clip, wall clock with the Python start: CPU 10.3 to 12.3 s, Apple GPU 2.6 to 4.9 s (about 3 times faster); the stems sum to the source within -32 dB on both.
- `--model htdemucs_ft` is about four times slower and a little cleaner; use it for a stem that ships alone.

## Checks

- `stems_sum`: the four stems add up to the source within -20 dB. A fail means the separation broke (a bad decode, a cut-off file).
- A stem the source does not have comes out near silent (vocals of an instrumental): read the sample peak in the `clipping` evidence.

## Known failures

- Reverb and backing vocals leak between vocals and other. Duck or EQ in the mix instead of chasing a perfect split.
- Spoken word over music separates less cleanly than singing; check the voice stem for music bleed in the pauses.
