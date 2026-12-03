---
id: engines/kling-avatar
kind: engine
title: Kling AI Avatar (talking head)
verified: 2026-12-03
models: [fal-kling-avatar-v2-standard, replicate-kling-avatar-v2]
sources:
  - https://fal.ai/models/fal-ai/kling-video/ai-avatar/v2/standard/llms.txt
  - https://replicate.com/kwaivgi/kling-avatar-v2
  - mycs data/models.json
---

# Kling AI Avatar (talking head)

A portrait image and a voice track in, a talking-head video as long as the audio out. Natural head and shoulder motion; the strongest of the list for a presenter who moves a little while speaking.

## Limits

- Inputs: `--image` (the portrait) and `--audio`; `--prompt` is optional. On Replicate, `--quality std` (default) or `pro`.
- fal: $0.0562 per second of output; the audio is uploaded to fal storage. Replicate: $0.056 (std) or $0.11 (pro) per second; the audio at most 5 MB, the image at least 300 px with an aspect from 1:2.5 to 2.5:1. Files over 1 MB go through Replicate's Files API.
- The reservation allows 1 s over the audio length; the settlement uses the billed or measured length. A 30 s paragraph at std costs about $1.69.
- No length limit is stated; keep one call to one paragraph (15 to 40 s).

## Prompt

The prompt steers manner, not words: the audio sets the words. One short sentence: `calm, friendly, small nods, looks into the lens`. Leave it out when the portrait already says it.

## Known failures

- A face under about 512 px, a three-quarter view, or a hand near the mouth: smeared lips.
- Music under the voice: the mouth moves on the beat. Lip-sync the dry voice, mix the music after.
- fal runs a safety checker on the inputs; a refused input fails the job and releases the call.

## Cost tips

- Pilot the first paragraph only, at the `pilot-take` gate, before the rest.
- Cut leading and trailing silence first: every second of silence is billed.
