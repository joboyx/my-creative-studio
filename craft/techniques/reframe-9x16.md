---
# Adapted from OpenMontage skills/creative/short-form.md and skills/creative/video-stitching.md
# (AGPL-3.0); modified: the crop rules of mycs video.cut.
id: techniques/reframe-9x16
kind: technique
title: Reframing to 9:16
verified: 2026-12-03
sources:
  - OpenMontage skills/creative/short-form.md
  - OpenMontage skills/creative/video-stitching.md
  - mycs data/checks/social-9x16.json
---

# Reframing to 9:16

A 16:9 frame holds about a third of its width in a 9:16 crop. The crop decides what the viewer can see, so choose it on purpose, per shot.

## In mycs

- `video.cut --crop-x <0..1>` takes the largest 9:16 window inside the picture (it finds and drops black bars), centred at `crop_x` of the width: one fixed crop per clip. Find the subject's x on a contact sheet of the source (`frames.contact`) before the cut, and look at a contact sheet of the clip after it.
- `video.reframe --aspect 9:16` (or `1:1`, `4:5`) moves the crop with the subject over a whole cut: the largest face, else a person, else the most eye-catching area, sampled 4 times a second. The path is smoothed (`--smooth`, seconds), its speed capped (`--max-pan`, frame widths per second), restarted at each hard cut, and it keeps the subject in the safe zone. Its `subject_in_frame` check passes when the subject's centre is in the safe zone in at least 90% of the samples. Use it for an assembled cut; title cards made by `video.assemble` stay whole.
- The subject finder of `video.reframe`: with `--device auto` on Apple silicon, Apple Vision (the Neural Engine, through a small Swift helper that it compiles once into the studio home with `swiftc`, a few seconds); else, and with `--device cpu`, OpenCV through `uv`. The asset settings record `backend` (`apple-vision` or `opencv`). On a 3-minute 800x450 talk it took 7.6 s against 10.3 s for OpenCV (most of a reframe is the encode). The two agree on the main subject's kind in 98% of the samples and on its centre within 5% of the frame width in 96.5%; the smoothed paths differ by a median of 0.4% of the width. Vision finds small and turned faces that OpenCV misses, and fewer false faces.

## Rules

- **Follow the speaker's face**, not the frame centre. `crop_x` is about the face's x divided by the frame width (0.35 for a speaker left of centre).
- **Lead room.** Give the face a little more room on the side it looks or talks to: shift the crop 0.03 to 0.05 towards that side.
- **Eyes in the upper third**, below the top safe band (14% of the height). A head cut at the chin or a face under the captions is a failed crop.
- **One crop per shot.** A static crop over a moving subject is fine until the subject leaves the window; then cut and start a new crop at the next shot, rather than pan by hand.
- **Two people talking** do not fit: crop to the one who speaks and cut when the other answers, or stack the two (top and bottom halves) as a deliberate layout. Say which at the plan gate.
- **Wide shots and slides** lose their meaning in 9:16. Drop the moment, or put the wide frame in the middle with a blurred or plain fill above and below, as a choice the user sees.
- **Resolution.** A crop of a 1080p source is 608 px wide, scaled up to 1080: it gets soft. Say so when the source is 1080p or less; a 4K source crops clean.
- **Never stretch.** Crop or pad; never scale the two axes by different amounts.

## Check

On the clip's contact sheet: the face inside the safe area in every frame, nothing that matters cut at the sides, no black bars (`no_bars` measures it). Record a `looked` check named `framing`.
