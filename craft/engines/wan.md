---
id: engines/wan
kind: engine
title: Wan image to video (Alibaba)
verified: 2026-12-03
models: [fal-wan-3.0-i2v, replicate-wan-2.1-i2v-480p]
sources:
  - https://fal.ai/models/alibaba/wan-3.0/image-to-video/llms.txt
  - https://replicate.com/wavespeedai/wan-2.1-i2v-480p
  - https://replicate.com/pricing
  - mycs data/models.json
---

# Wan image to video (Alibaba)

Both models start from a first frame (`--image` is required). The prompt describes the motion, not the picture.

## Wan 3.0 on fal (`fal-wan-3.0-i2v`)

- `--seconds` 2 to 30, `--resolution` 480p, 720p or 1080p ($0.05, $0.10, $0.20 per second). The aspect defaults to `adaptive` (the aspect of the image); set `--aspect 9:16` only when the image is not 9:16 already.
- The longest clip in the list: use it for one continuous shot instead of a chain of short clips.
- fal rewrites the prompt by default (prompt expansion). Keep your prompt short and concrete so the rewrite has little to invent.
- The API has an `audio` input that defaults to on; mycs does not send it, so expect a sound track you may not want. Strip or replace it in the edit. (Inference from the API page.)
- There is no negative prompt. Say what should happen, not what should not.
- The page does not say how close the output keeps to the asked length: the reservation allows 1 s more, and the settlement uses the measured length.

## Wan 2.1 on Replicate (`replicate-wan-2.1-i2v-480p`)

- 480p only, about 5 s (81 frames at 16 fps), no length input, $0.09 per second.
- Not preferred: its host's moderation step failed every call on 2026-12-03 (error E002). Use `engines/seedance` for image to video until a test call passes again.
- 16 fps looks choppy next to 24 or 30 fps material. Convert the frame rate once, at the final render.

## Prompt

- One subject, one motion, one camera move: `the paper boat drifts left on the current; slow push-in; leaves fall in the background`.
- Name the camera move with one primitive (`pan left`, `dolly in`, `static`); do not mix a zoom and a dolly.
- Keep the start frame clean: a sharp, well-lit PNG in the target aspect. A soft or JPEG-blocky frame gets softer.

## Known failures

- Fast or complex physics (splashes, crowds, hands) morph. Choose slow, simple motion.
- Text in the frame warps as it moves.
