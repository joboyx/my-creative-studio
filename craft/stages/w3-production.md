---
# Adapted from OpenMontage skills/meta/reviewer.md and skills/creative/chained-clip-continuity.md
# (AGPL-3.0); modified: the W3 stage of mycs, takes and per-asset checks.
id: stages/w3-production
kind: stage
title: 'W3 Production: what good looks like'
verified: 2026-12-03
sources:
  - OpenMontage skills/meta/reviewer.md
  - OpenMontage skills/creative/chained-clip-continuity.md
  - OpenMontage skills/meta/voice-performance-director.md
---

# W3 Production: what good looks like

Make, capture or source each asset of the plan. Production stops only on an exception (a failed slot, the budget, a gate).

## Pilot first

Make one row end to end before the batch: the riskiest one. It proves the crop, the look, the voice or the chain on one item, where a fix is cheap. Ask at `pilot-take` before you spend on the rest.

## Per asset

- **Probe it:** duration, size, frame rate, sound (the tools record measured checks; `mycs run video.probe` for a file you made).
- **Look at it:** a contact sheet (3 frames) before anything expensive builds on it (`techniques/contact-sheet-review`). Hands, faces, text, framing, the look bible.
- **Record what you saw** as a `looked` check, with the frame and the fact.
- **One slot, one purpose:** every take goes in its plan row's slot. Reject a take you replace, so its checks stop blocking.

## Paid takes

- Read the model's engine note before the first call of a model (`mycs craft show <id>`).
- Find the shot cheap (low resolution, short), then make the keeper with the same prompt and seed.
- Change the prompt between failed takes, not only the seed. Two failed takes of a slot stop production: ask the user.
- Write the prompt, model, settings and seed in each take's note so a retake matches.

## Review it

- Every row of the plan has a picked take that passed its checks.
- The takes look like one piece side by side (one contact sheet across the slots).
- Spend so far against the estimate: over by a third or more, tell the user before going on.
