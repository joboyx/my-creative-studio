---
# Adapted from OpenMontage skills/creative/short-form.md (upload specs) and skills/meta/reviewer.md
# (publish review) (AGPL-3.0); modified: the W6 stage of mycs.
id: stages/w6-delivery
kind: stage
title: 'W6 Delivery: what good looks like'
verified: 2026-12-03
sources:
  - OpenMontage skills/creative/short-form.md
  - OpenMontage skills/meta/reviewer.md
  - https://c2pa.org/specifications/
  - mycs data/platforms.json
---

# W6 Delivery: what good looks like

Masters plus one file per platform, each checked against its spec, with a rights log. Ends with: delivered.

## Good delivery

- **One master** per deliverable (the approved version, at full quality), then one file per platform made from it with `mycs run deliver.platform`: size, frame rate, codec, loudness and true peak set and checked.
- **Every file passes its checks.** A file that fails ships nowhere; tell the user which file, platform, check and value. Never loosen a threshold to pass; that is the user's call.
- **Subtitles** as a separate file where the platform takes one, besides any burned-in captions.
- **A rights log:** each source and asset with its licence and origin, each paid model used, and each generated asset marked as generated: `rights.ai_made` of its asset record, true for every output of a generative tool and every file made from one (some models embed a watermark or provenance data, such as SynthID or C2PA; say which).
- **No flashes:** no more than three bright flashes in any second, for viewers with photosensitive epilepsy.

## Review it

- Open each delivered file (not the master): plays from the start, right length, sound present, first and last frame not black.
- Count: every deliverable × every platform the brief named, and nothing extra.
- Compare against the promise: what the user approved at W1 and W2 is what is in `deliver/`.
- Tell the user where the files are and what did not ship, and why.
