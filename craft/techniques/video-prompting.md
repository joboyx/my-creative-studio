---
# Adapted from OpenMontage skills/creative/video-gen-prompting.md (AGPL-3.0); modified: condensed
# to the universal structure and vocabulary; model limits are in the engine notes.
id: techniques/video-prompting
kind: technique
title: Prompting video models
verified: 2026-12-03
sources:
  - OpenMontage skills/creative/video-gen-prompting.md
  - https://cloud.google.com/vertex-ai/generative-ai/docs/video/video-gen-prompt-guide
  - https://help.runwayml.com/hc/en-us/articles/39789879462419-Gen-4-Video-Prompting-Guide
---

# Prompting video models

Models describe subjects and scenes well and fail on motion, space and camera. Fill all five slots, every time. Read the engine note of the model for its limits (`mycs models --json` names it in `craft`).

## The five slots

```
Subject   who or what, with the 3-6 visual facts that tell it apart
Motion    the actions in time order; who touches what
Scene     place, time of day, weather; overlays listed separately
Space     shot size, where in frame, foreground/background, and how that changes
Camera    speed, lens, height, angle, focus, steadiness, movement
```

Write so that someone who never saw the shot could picture it from the text alone. If they could not, the model will not render it.

## Camera words mean one thing each

- **dolly** moves the camera; **zoom** changes the lens. **pan** turns the camera; **truck** slides it sideways. Models follow whichever word dominates; never write both.
- **static** means no move, no zoom, no focus change. If anything moves, name that move instead.
- **bird's-eye** is straight down; **aerial** is height. A drone at 45° is a high angle from aerial height.
- One camera move per clip. Two moves in 5 s read as a shaky mistake.

## Name the cause, not the mood

| Not this   | This                                                                 |
| ---------- | -------------------------------------------------------------------- |
| sad        | tears on her cheek, shoulders slumped, staring at an empty chair     |
| epic       | low angle, 24 mm wide, sun directly behind the subject, flare on rim |
| cinematic  | anamorphic lens, shallow depth of field, golden-hour side light      |
| moves fast | sprints three steps and vaults the railing                           |

"Beautiful", "moody", "inspiring" and "cinematic" do not change pixels.

## Keep it possible

- One subject doing one thing in 5 s. Split a story into shots.
- Simple physics: walking, turning, pouring. Crowds, splashes, fights and hands at speed break.
- No readable text, signs or logos in the clip: add text in the edit.
- One speaker per clip, if the model speaks at all.
- One light setup: "bright noon" and "neon night" together make the model pick one.

## Iterate

1. Subject, action, setting. See what comes back.
2. Add one element at a time: camera, then light, then style.
3. A misfire: strip back. Freeze the camera, simplify the action.
4. A keeper: write down the prompt, model, seconds, resolution and seed in the take's note, so a retake matches.
