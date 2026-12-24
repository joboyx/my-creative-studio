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

Masters plus the platform files, each checked against its spec, with a rights log. Ends with: delivered.

## Good delivery

- **One master** per deliverable (the approved version, at full quality, `mycs run deliver.file --kind video`), then the platform file made from it with `mycs run deliver.platform`: size, frame rate, codec, loudness and true peak set and checked. One file serves all the platforms whose specs are the same (`--platform tiktok,reels,shorts`); a file per platform only when the specs conflict. A stream that already meets the spec is copied, not encoded again.
- **Every file passes its checks.** A file that fails ships nowhere; tell the user which file, platform, check and value. Never loosen a threshold to pass; that is the user's call.
- **Subtitles** as a separate file where the platform takes one, besides any burned-in captions (SRT or VTT, made with `subtitles.make` before the final gate, so they are on the page with the cut, then `deliver.file --kind subtitles`).
- **A rights log**, delivered last (`deliver.file --kind rights`): each source with its licence, author, origin and credit line, each paid model used, and each generated asset marked as generated: `rights.ai_made` of its asset record, true for every output of a generative tool and every file made from one (some models embed a watermark or provenance data, such as SynthID or C2PA; say which). With `c2patool` installed, delivered media carry a C2PA label; without it, say that the label was skipped.
- Kinds, order and checks: `techniques/delivery-files`.
- **No flashes:** no more than three bright flashes in any second, for viewers with photosensitive epilepsy.

## Review it

- Open each delivered file (not the master): plays from the start, right length, sound present, first and last frame not black.
- Count: every deliverable has a file for every platform the brief named, and nothing extra.
- Compare against the promise: what the brief and the plan say, and what the user approved when a gate asked, is what is in `deliver/`.
- Tell the user where the files are and what did not ship, and why.
