---
# Adapted from OpenMontage skills/creative/video-stitching.md and tools/video/video_compose.py
# (AGPL-3.0); modified: the edit list and checks of mycs video.assemble.
id: techniques/assemble-edit-list
kind: technique
title: Assembling a cut from an edit list
verified: 2026-12-03
sources:
  - OpenMontage skills/creative/video-stitching.md
  - OpenMontage tools/video/video_compose.py
  - https://ffmpeg.org/ffmpeg-filters.html#xfade
  - mycs schemas/edit-list.schema.json
---

# Assembling a cut from an edit list

`video.assemble` renders an edit list (a JSON asset) into the next version of a deliverable. The list is the cut: keep it, change it, assemble again. Every asset it names becomes a parent of the version, so the rights log finds them.

## The list

```json
{
  "size": { "width": 1920, "height": 1080 },
  "fps": 30,
  "fit": "cover",
  "clips": [
    { "title": "Field notes", "subtitle": "A short film", "duration": 3 },
    { "asset": "as_…", "in": 12, "out": 19, "transition": { "type": "crossfade", "duration": 1 } },
    { "asset": "as_…", "duration": 5, "transition": { "type": "dip", "duration": 0.8 } }
  ],
  "overlays": [
    {
      "asset": "as_…",
      "start": 2,
      "end": 9,
      "fade": 0.3,
      "box": { "x": 40, "y": 40, "width": 220 }
    }
  ],
  "tracks": [{ "asset": "as_…", "start": 0, "in": 0, "level_db": -18, "fade_in": 1, "fade_out": 2 }]
}
```

- A video clip takes `in` and `out` (source seconds); a still and a title card take `duration`.
- `transition` joins a clip to the one before it: `cut` (default), `crossfade` (both overlap for `duration`) or `dip` (through black). An overlap shortens the timeline: three 6 s clips with two 1 s crossfades last 16 s.
- `fit: cover` crops to fill the frame; `contain` pads. One frame size and rate for the whole cut.
- `level_db` on a clip sets its own sound; a track (music, voice) mixes under it at its level. Duck music to −18 to −24 dB under speech.
- Add the list with `mycs asset add work/cut.json --licence own-work --source "edit list" --type text`, then `mycs run video.assemble --list <asset_id> --deliverable cut-16x9`.

## Craft

- **Title cards keep to the centre column** a 9:16 crop keeps (the tool lays them out so), so one 16:9 cut can be reframed without losing text.
- Crossfade 0.5 to 1 s between shots of one scene; dip to black between scenes or at the end; a hard cut on action or on the beat (see `principles/editing-grammar`).
- Hold a still 3 to 6 s; a title 2 to 4 s (long enough to read twice).
- Under a voice track, lower the clip sound with `level_db` (−12 to −20) instead of muting it: a little room tone sounds real.

## Checks

`duration` (the list's timeline, within one frame), `size`, `fps`, `black_gaps` (no black stretch the list did not ask for: dips, title cards with a black background and the sources' own black are allowed) and `audio` (one sound track as long as the picture). Look at a contact sheet (`mycs run frames.contact --source <version>`) before you show it.
