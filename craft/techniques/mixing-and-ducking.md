---
# Adapted from OpenMontage tools/audio/audio_mixer.py and skills/creative/sound-design.md
# (AGPL-3.0); modified: the mix spec, levels and ducking that mycs audio.mix uses.
id: techniques/mixing-and-ducking
kind: technique
title: Mixing and ducking
verified: 2026-12-09
sources:
  - https://ffmpeg.org/ffmpeg-filters.html#amix
  - https://ffmpeg.org/ffmpeg-filters.html#volume
  - https://ffmpeg.org/ffmpeg-filters.html#afade
  - https://ffmpeg.org/ffmpeg-filters.html#aeval
  - https://www.remotion.dev/docs/audio/volume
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
- The `ducking` check measures the dip of the music before and after the duck, window by window: within 2 dB of the asked depth under speech, and back up away from speech. With no music under a voice, or with `depth_db` 0, it passes: there is nothing to duck.
- A release of 300 to 600 ms lets the music swell into the pause. Under 150 ms sounds like a gate.

## Baked clip sound: cuts and mutes

A clip with cuts inside it, or with a muted word (a swear), gets its sound baked into one WAV before the picture is rendered. A track's `segments` are the parts of its asset (a video's sound works too) that play, joined end to end; `edge_fade_ms` (30 by default) fades out before and in after every edge; `mutes` hold a range at `db` (-100 is silence) from its first sample, with a `ramp_ms` ramp outside it. Times are seconds of the asset, the same as the picture's cuts.

```json
{
  "lufs": -14,
  "tracks": [
    {
      "asset": "as_01J8Z3K5M7N9P1Q3R5S7T9V1W3",
      "role": "voice",
      "segments": [
        { "from": 4.7, "to": 21.8 },
        { "from": 23.6, "to": 34.7 }
      ],
      "mutes": [{ "from": 32.98, "to": 33.6, "db": -35 }]
    }
  ]
}
```

- The WAV is as long as the joined segments, at the spec's loudness. Play it at volume 1 from the first frame of the render: `<Audio src={projectFile(props.sound)} />`. Never animate `<Audio volume>` for a fade or a mute: Remotion sets it once per video frame, so a fade steps 7 to 15 dB at a time and a mute starts up to a frame late.
- Place a mute's `from` on the first sound of the word (a fricative such as 'sh' starts it); keep the next word outside `to` plus the ramp. Bake again whenever a segment or a mute moves.
- The `edges` check reads each join in 10 ms windows: it passes when the step across the join is within the step the bed itself makes plus 3 dB, or when both sides dip into the fade. A steady bed (fire, music, crowd) is fine; a fail names the join, the band and the levels. A cut inside a word is not something it hears: check the words at each cut on the transcript of the render.
- The `mutes` check measures each range from its first sample against the same track unmuted.

## Check by ear and by number

- `loudness`, `true_peak`, `clipping`, `silence` (no 2 s of dead air) and `ducking` must pass; with segments or mutes, `edges` and `mutes` too.
- Listen once on a phone speaker or small headphones: the voice must be clear in the first words, the music audible in the pauses.
