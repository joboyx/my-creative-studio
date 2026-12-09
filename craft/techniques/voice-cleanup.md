---
# Adapted from OpenMontage tools/audio/audio_enhance.py (AGPL-3.0); modified: the filters, defaults
# and measured checks of mycs audio.clean.
id: techniques/voice-cleanup
kind: technique
title: Voice cleanup
verified: 2026-12-03
sources:
  - https://ffmpeg.org/ffmpeg-filters.html#afftdn
  - https://ffmpeg.org/ffmpeg-filters.html#highpass
  - OpenMontage tools/audio/audio_enhance.py
---

# Voice cleanup

Clean a recorded voice before it goes into a mix: a quiet hiss under a voice becomes loud once the mix is brought up to -16 LUFS.

## Steps

- `mycs run audio.clean --source <voice>`: a high-pass at 80 Hz (rumble, handling, wind), FFT denoise of 12 dB with noise tracking, then two passes to -16 LUFS under -1 dBTP.
- Raise `--denoise` in steps of 4 (16, 20) for a noisy room. Above about 20 dB the voice starts to sound underwater: listen to the `s` and `t` sounds.
- Raise `--highpass` to 100 or 120 Hz for a thin male voice in wind; lower it to 60 for a deep voice in a quiet room. `0` turns a step off.
- Clean the voice alone. A voice with music under it: split it first with `audio.separate --stem vocals`, clean that, and mix the music back in with `audio.mix`.

## Checks

- `noise`: how far the speech stands above the noise floor after the clean against before; it must not drop by more than 0.5 dB. With `--denoise 0` (loudness and limiter only, for example on a loud clip window) it does not run: the loudness pass lifts the quiet windows with the loud ones, so the floor rises by design.
- `speech_kept`: the share of speech windows that are still speech after the clean; under 0.9 means the denoise ate quiet words, so lower `--denoise`.
- `loudness`, `true_peak`, `clipping` and `duration` as for every audio output.

## Known failures

- Music, crowd noise or a second voice is not noise to the denoiser: it stays. Use `audio.separate`.
- Hard clipping in the source cannot be undone; ask for another take.
