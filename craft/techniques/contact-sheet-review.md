---
# Adapted from OpenMontage skills/meta/reviewer.md and skills/creative/video-editing.md
# (AGPL-3.0); modified: the looked check of mycs on frames.contact sheets.
id: techniques/contact-sheet-review
kind: technique
title: Contact-sheet review
verified: 2026-12-03
sources:
  - OpenMontage skills/meta/reviewer.md
  - OpenMontage skills/creative/video-editing.md
  - mycs data/tools/frames.contact.json
---

# Contact-sheet review

You cannot watch a video, but you can read a grid of its frames. A contact sheet is the cheap look before an expensive step and the evidence behind a `looked` check.

## When

- **Before a paid or slow step:** a 3-frame sheet of the start image or the pilot, before a batch of generations or a long render.
- **After every cut, take and version:** `mycs run frames.contact --source <asset_id> --count 3` (6 for a clip over 30 s, or to find a moment).
- **For a note:** a sheet around the note's time answers "what is on screen there".

## What to look at, in this order

1. **The thing the shot is for.** Is the subject there, whole, in focus, the right one?
2. **Framing.** Faces inside the safe area, eyes in the upper third, nothing cut at an edge, no black bars.
3. **Text.** Every word spelled right and readable at phone size; captions off the face.
4. **Bodies and objects.** Hands with five fingers, no merged limbs, no melting objects, the same face from frame to frame.
5. **Continuity.** The same colour, light and wardrobe across the frames and against the look bible.
6. **Start and end.** No black or frozen first or last frame.

## Record what you saw

```sh
mycs check record --asset <asset_id> --kind looked --name framing --verdict fail --note "frame 2: speaker's chin cut at the bottom; crop_x 0.42 too far right"
```

- Name the frame and the fact. "Looks good" is not a note; "all 3 frames: face centred, captions above the bottom band" is.
- One check name per question (`framing`, `captions`, `continuity`, `text`). Record again with the same name after the fix; the new verdict replaces the old.
- A sheet shows samples, not every frame: a fast glitch between samples can hide. For a shot that moves fast, take more frames around the movement.
- When you cannot read images, record `--verdict not_run`; never `pass`.
