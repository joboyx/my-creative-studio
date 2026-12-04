---
# Adapted from OpenMontage skills/creative/sound-design.md and skills/core/ffmpeg.md (AGPL-3.0);
# modified: the two-pass method that mycs deliver.platform uses, with its targets.
id: techniques/two-pass-loudness
kind: technique
title: Two-pass loudness
verified: 2026-12-03
sources:
  - https://ffmpeg.org/ffmpeg-filters.html#loudnorm
  - https://www.itu.int/rec/R-REC-BS.1770
  - OpenMontage skills/creative/sound-design.md
  - OpenMontage skills/core/ffmpeg.md
  - mycs data/checks/social-9x16.json
---

# Two-pass loudness

Platforms turn loud files down, and quiet files sound weak next to the rest of the feed. Set the loudness once, on the finished mix, in two passes.

## Targets

| Where                          | Integrated loudness | True peak at most |
| ------------------------------ | ------------------- | ----------------- |
| Reels, Shorts, TikTok, YouTube | −14 LUFS            | −1 dBTP           |
| Podcast, voice-only            | −16 LUFS            | −1 dBTP           |
| Broadcast                      | −23 or −24 LUFS     | −1 or −2 dBTP     |

The `social-9x16` check profile holds −14 LUFS ±1 LU and −1 dBTP. Keep 0.5 dB more headroom than the limit: an encode to AAC can raise the peaks.

## In mycs

`mycs run deliver.platform` does both passes and checks the result (`loudness`, `true_peak`). Do not level a clip before it: a second normalisation on top changes nothing good and can pump.

## By hand (a mix you make yourself)

1. **Measure.** `ffmpeg -i mix.wav -af loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json -f null -` prints `input_i`, `input_tp`, `input_lra`, `input_thresh` and `target_offset`.
2. **Apply** with the measured values and `linear=true`:
   `loudnorm=I=-14:TP=-1.5:LRA=11:measured_I=…:measured_TP=…:measured_LRA=…:measured_thresh=…:offset=…:linear=true`, then `aresample=48000` (loudnorm works at 192 kHz inside).
3. **Measure the output again.** It must be within 1 LU of the target.

One pass (`loudnorm` with no measured values) is dynamic: it rides the gain through the file and makes speech pump. Use it only for a preview.

## When linear gain cannot reach the target

Short, spiky speech (a laugh, a shout, a plosive) has peaks that hit the ceiling before the average reaches −14 LUFS. Linear mode then stops short. Fix it in this order:

1. Fix the source: clip-gain the few peaks down, or compress the voice (about 3:1, fast attack) before the mix.
2. Apply the gain anyway and hold the peaks with a true-peak limiter (`alimiter` at the ceiling, at 4× the sample rate), then measure and correct the gain once more. This is what `deliver.platform` does. The AAC encode after it can lift the peaks between samples again (square-edged or clipped sound rings after the low pass), so `deliver.platform` also measures the true peak of the encoded file and, when it is over, limits again with the ceiling lowered by the overshoot (the asset settings record it as `true_peak_relimited`).
3. Still short: tell the user the measured value. Never change the threshold to pass the check; that is the user's call.

## Mix before you level

- Speech is the reference. Music under speech sits 18 to 20 dB lower; effects 6 dB or more below speech.
- Level the whole mix, never each clip or window: per-part levelling makes the joins jump.
