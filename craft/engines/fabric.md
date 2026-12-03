---
id: engines/fabric
kind: engine
title: VEED Fabric (talking head)
verified: 2026-12-03
models: [fal-fabric-1.0, replicate-fabric-1.0]
sources:
  - https://fal.ai/models/veed/fabric-1.0/llms.txt
  - https://replicate.com/veed/fabric-1.0
  - mycs data/models.json
---

# VEED Fabric (talking head)

A portrait image and a voice track in, a talking-head video out, at 480p or 720p. It takes no prompt: the portrait and the audio decide everything.

## Limits

- Inputs: `--image`, `--audio`, `--resolution` 480p (default in mycs) or 720p. On fal the audio is uploaded to fal storage; on Replicate a file over 1 MB goes through its Files API.
- $0.08 per second at 480p, $0.15 at 720p, on both. The reservation allows 1 s over the audio length; the settlement uses the billed or measured length.

## When to pick it

- A draft or a pilot at 480p costs more per second than `fal-kling-avatar-v2-standard`; pick Fabric when the portrait is a stylised or illustrated face, or when Kling's head motion is too much for the brief.
- Deliver vertical video at 720p and upscale only if the platform asks for 1080p.

## Known failures

- No prompt means no control of the manner: a cheerful portrait gives a cheerful delivery.
- The same framing faults as every avatar model: small face, profile, a hand near the mouth.

## Cost tips

- Choose the face and the resolution at 480p on one paragraph, then make the rest at 720p.
