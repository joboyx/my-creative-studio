---
# Adapted from OpenMontage skills/core/color-grading.md (AGPL-3.0); modified: condensed into
# colour rules and an ffmpeg order.
id: principles/colour
kind: principle
title: Colour and grade
verified: 2026-12-03
sources:
  - OpenMontage skills/core/color-grading.md
  - https://ffmpeg.org/ffmpeg-filters.html#lut3d-1
  - https://www.itu.int/rec/R-REC-BT.709
---

# Colour and grade

Colour tells the viewer that shots belong together. Correct first, then grade, and keep one look for the whole piece.

## Order

1. **Correct:** levels and white balance, so white is white and black is black in every shot.
2. **Match:** shots of one scene to each other (the same skin, the same sky).
3. **Grade:** the one creative look, the same for every shot.

In ffmpeg: `normalize` or `curves` for levels, `colortemperature` for white balance, `colorbalance` for shadows, mids and highlights, `eq` for the final contrast and saturation, then a `lut3d` look last. A LUT at 60 to 85% strength (blend it over the corrected shot) looks graded; at 100% it usually looks overdone.

## Rules

- **Skin first.** Check a frame with a face after every change: not orange, green or grey. Keep saturation at or under 1.2 on shots with people.
- **One palette.** A neutral base, one or two accent colours, from the look bible. Colours with no reason (a purple gradient by default) read as generic.
- **Generated clips drift.** Each call shifts colour and brightness a little. Grade the joined timeline as one, not each clip.
- **Mood from light, not filters.** "Moody" is low-key light and lifted shadows, not a dark filter over a flat shot.
- **Deliver in BT.709**, 8-bit, for the web. HDR only when the brief asks and the platform takes it.
- **Contrast for text.** Where text sits on the picture, check 4.5:1 against the graded frame, not the ungraded one.

## Check

Put frames of every scene side by side on one contact sheet: they should look like one film. Look at the darkest and brightest frames for crushed blacks and clipped whites.
