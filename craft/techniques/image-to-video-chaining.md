---
# Adapted from OpenMontage skills/creative/chained-clip-continuity.md and
# skills/creative/video-stitching.md (AGPL-3.0); modified: the method without the OpenMontage
# clip_join and ambience_windows tools, for mycs and ffmpeg.
id: techniques/image-to-video-chaining
kind: technique
title: Image-to-video chaining and continuity
verified: 2026-12-03
sources:
  - OpenMontage skills/creative/chained-clip-continuity.md
  - OpenMontage skills/creative/video-stitching.md
  - OpenMontage skills/creative/video-gen-prompting.md
---

# Image-to-video chaining and continuity

A generated clip is 5 to 15 s. A longer continuous shot, or a recurring subject across shots, needs each clip to start from the right frame and to join without a visible seam.

## Keep the subject the same

- **One start frame per subject.** Make or pick one image of each character, product or place, check it, and start every clip of it from that image or from a frame of an earlier clip. Two text-to-video calls make two different people.
- **Repeat the facts.** Write the same 3 to 6 visual facts (hair, clothes, colour, size) word for word in every prompt. "The same woman" does not work.
- **One look sentence.** Keep the light, lens and grade sentence identical across clips.
- **Same model, same resolution, same frame rate** for a chain. A switch changes the look at the join.

## Chain one continuous shot

The model re-renders the start image softly: measured on one image-to-video model, frames 0 to 2 drop to about half the sharpness of the start frame and the brightness slides for about 8 frames. A hard cut onto them flickers at every join.

1. **Plan the overlap.** Start clip N+1 from a frame about 1 s before the end of clip N, and make each clip about 1 s longer than its screen time.
2. **Export the start frame as PNG** (lossless) at the source frame rate: `ffmpeg -sseof -1 -i cN.mp4 -frames:v 1 cN1-start.png`. A JPEG adds its own softness.
3. **Join with a short dissolve** over the overlap, placed after the new clip settles (about 6 frames in): `xfade=transition=fade:duration=0.3:offset=<t>`. Do not hard-cut.
4. **Match colour** at the join if the brightness still steps: a small `eq` or `colorbalance` on the new clip, fading out over 2 s.
5. **Keep one frame rate** through the joins; convert to the delivery rate once, at the end.

Make two clips, join them and look at the join frame by frame before you pay for the rest of the chain.

## Sound across the chain

Never keep each clip's own sound: its character changes at every join. Strip the clip audio and lay one continuous bed (ambience or music) over the joined timeline, levelled once (`techniques/two-pass-loudness`).

## Check

- Contact sheet of the 0.5 s around each join: no flash, no jump in sharpness, colour or subject position.
- Motion direction continues across the join (a pan left does not turn into a pan right).
- Listen to each join: no change in level or tone.
