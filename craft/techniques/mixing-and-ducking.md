---
# Adapted from OpenMontage tools/audio/audio_mixer.py and skills/creative/sound-design.md
# (AGPL-3.0); modified: the mix spec, levels and ducking that mycs audio.mix uses.
id: techniques/mixing-and-ducking
kind: technique
title: Mixing and ducking
verified: 2026-12-03
sources:
  - https://ffmpeg.org/ffmpeg-filters.html#amix
  - https://ffmpeg.org/ffmpeg-filters.html#volume
  - OpenMontage tools/audio/audio_mixer.py
  - OpenMontage skills/creative/sound-design.md
---

# Mixing and ducking

A voice-over mix is three layers: the voice on top, music under it, effects on the cuts. The voice must be clear on a phone speaker; the music must come up where the voice stops.

## The mix spec

`mycs run audio.mix --spec work/mix.json --slot mix` reads a JSON file (`schemas/mix.schema.json`):

```json
{
  "length_s": 30,
  "lufs": -16,
  "duck": { "depth_db": 12, "attack_ms": 50, "release_ms": 400 },
  "tracks": [
    { "asset": "as_01J8Z3K5M7N9P1Q3R5S7T9V1W3", "role": "voice", "at": 1.5 },
    { "asset": "as_01J8Z3K5M7N9P1Q3R5S7T9V1W4", "role": "music", "loop": true },
    { "asset": "as_01J8Z3K5M7N9P1Q3R5S7T9V1W5", "role": "sfx", "at": 12.2, "gain_db": -4 }
  ]
}
```

- Every track is levelled to -23 LUFS first, then moved by `gain_db` or its role's default: voice 0, music -18, sfx -8. Start from the defaults; move a track 2 to 3 dB at a time.
- `at` places a track on the timeline; `from` and `to` take a part of the asset. A looped bed fills the mix from `at` to the end; music fades in 1 s and out 2 s unless `fade_in` and `fade_out` say otherwise.
- Without `length_s` the mix ends with the last voice or effect.
- The whole mix then goes to `lufs` (two passes) under the `true_peak` ceiling: -16 LUFS and -1 dBTP for the web and social; -14 for most video platforms (`deliver.platform` sets its own).

## Ducking

- The music dips by `depth_db` wherever the voice bus has speech, ramping down over `attack_ms` and up over `release_ms`. Pauses shorter than attack plus release are bridged, so the music does not pump between words.
- 12 dB suits a busy bed; 6 to 8 dB a quiet one; 15 to 18 dB music with vocals or a strong lead (or use the `accompaniment` stem of `audio.separate`).
- The `ducking` check measures the dip of the music before and after the duck, window by window: within 2 dB of the asked depth under speech, and back up away from speech.
- A release of 300 to 600 ms lets the music swell into the pause. Under 150 ms sounds like a gate.

## Check by ear and by number

- `loudness`, `true_peak`, `clipping`, `silence` (no 2 s of dead air) and `ducking` must pass.
- Listen once on a phone speaker or small headphones: the voice must be clear in the first words, the music audible in the pauses.
