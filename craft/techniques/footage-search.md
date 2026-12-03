---
# Adapted from OpenMontage tools/analysis/scene_detect.py and skills/creative/scene-detect-usage.md
# (AGPL-3.0); modified: the shot list, search and checks of mycs scene.detect and video.search.
id: techniques/footage-search
kind: technique
title: Finding shots and moments in footage
verified: 2026-12-03
sources:
  - OpenMontage tools/analysis/scene_detect.py
  - OpenMontage skills/creative/scene-detect-usage.md
  - https://ffmpeg.org/ffmpeg-filters.html#select_002c-aselect
  - https://huggingface.co/Xenova/clip-vit-base-patch32
---

# Finding shots and moments in footage

Long footage hides its best moments. Find the shots first, then search them, then look.

## Shots

`mycs run scene.detect --source <asset_id>` writes the shot list: each shot's start, end and the cut's scene score. `mycs run frames.contact --source <asset_id> --shots <shot list>` shows one frame per shot (up to 24, in order).

- It finds hard cuts. Crossfades, dips and fast pans are not cuts; a long single shot stays one shot.
- `--threshold 0.3` suits most footage. Lower it (0.2) for dark or soft footage; raise it (0.4) when flashes or fast motion split shots.
- `--min-shot 0.5` merges flicker into the shot before it.

## Search

`mycs run video.search --source <asset_id> --query "rocket on the pad"` finds:

- **What is said**, with `--transcript <asset_id>` (from `speech.transcribe`): segments that hold the query's words; the whole phrase scores 1.
- **What is shown**: one frame per shot (every 4 s in a long shot) scored against the query with CLIP. A score of 0.25 to 0.35 is a match; under 0.22 is not kept.

It finds things and scenes the web shows a lot: a rocket, a crowd, a beach at sunset, a laptop on a desk. It does not find a person by name, small text on screen, an action that needs motion to see (a jump that is a still frame mid-air is fine), or anything only the sound shows. The first run downloads the model (about 150 MB) once.

## Then look

A hit is a lead, not a pick. Look at the frames (`frames.contact`) and play the stretch before you put it in an edit list.
