---
# Adapted from OpenMontage skills/creative/screen-recording.md (AGPL-3.0); modified: the zoom list
# and checks of mycs video.zoom.
id: techniques/screen-zoom
kind: technique
title: Zooms in screen recordings
verified: 2026-12-03
sources:
  - OpenMontage skills/creative/screen-recording.md
  - https://ffmpeg.org/ffmpeg-filters.html#perspective
---

# Zooms in screen recordings

A screen recording at full size shows everything and nothing. Zoom to where the action is, hold, and zoom out.

## The zoom list

A JSON file, one entry per zoom, in time order, never overlapping:

```json
[
  { "start": 2.0, "end": 6.5, "region": { "x": 820, "y": 140, "w": 640, "h": 360 } },
  { "start": 9.0, "end": 12.0, "x": 300, "y": 700, "scale": 2, "ease": 0.4 }
]
```

- `region` zooms so the box fills 90% of the frame; `x`, `y` and `scale` zoom to a point (a click).
- `ease` is the time in and out, 0.5 s by default; the move uses a smoothstep curve, so it starts and stops softly.
- `mycs run video.zoom --source <asset_id> --zooms work/zooms.json`.

## Craft

- One zoom per idea: the field being filled, the button being clicked. Hold at least 1.5 s after the ease.
- Scale 1.5 to 2.5. Past 3, text in a 1080p capture gets soft.
- Ease 0.3 to 0.6 s. Faster feels like a jump; slower drags.
- Find the regions on a contact sheet of the source (`frames.contact`), in source pixels.

## Checks

`duration` and `size` (the recording's own), `zoom_targets` (each region inside the frame at full zoom) and `audio` (the sound is copied).
