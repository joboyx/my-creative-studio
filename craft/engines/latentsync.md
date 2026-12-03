---
id: engines/latentsync
kind: engine
title: LatentSync (lip-sync)
verified: 2026-12-03
models: [fal-latentsync]
sources:
  - https://fal.ai/models/fal-ai/latentsync/llms.txt
  - mycs data/models.json
---

# LatentSync (lip-sync)

Open-weights lip-sync on fal: footage and a new voice track in, the footage with the mouth redrawn out. A flat $0.20 for up to 40 s, so the cheapest way to try a dub.

## Limits

- Inputs: `--video` and `--audio` (uploaded to fal storage, at most 90 MB each), `--seed`.
- mycs sends `loop_mode: loop`: when the audio is longer than the footage, the footage loops. Cut the footage to the line instead of relying on the loop; a loop shows as a jump.
- $0.20 up to 40 s; above that, $0.005 per second of output.

## When to pick it

- Drafts and pilots of a dub; long lines where the flat price wins.
- For a close-up hero shot, compare one take against `fal-sync-lipsync-2` before you commit the batch.

## Known failures

- Softer mouth detail than the paid commercial models in close-ups.
- Same faults as all lip-sync: a turned head, a hand or microphone over the mouth.

## Cost tips

- Up to 40 s costs the same: batch short lines of one shot into one call only when they share the footage.
