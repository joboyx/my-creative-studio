---
# Adapted from OpenMontage skills/meta/voice-performance-director.md and
# skills/creative/sound-design.md (AGPL-3.0); modified: cut down to the two ElevenLabs models of
# the mycs model list.
id: engines/elevenlabs
kind: engine
title: ElevenLabs speech
verified: 2026-12-03
models: [elevenlabs-flash-v2.5, elevenlabs-multilingual-v2]
sources:
  - https://elevenlabs.io/docs/overview/models
  - https://elevenlabs.io/pricing/api
  - OpenMontage skills/meta/voice-performance-director.md
  - OpenMontage skills/creative/sound-design.md
  - mycs data/models.json
---

# ElevenLabs speech

## Pick the model

| Model                        | Use for                                                                | Limit per call | Price per 1k chars |
| ---------------------------- | ---------------------------------------------------------------------- | -------------- | ------------------ |
| `elevenlabs-multilingual-v2` | narration that ships: the most stable long-form delivery, 29 languages | 10,000 chars   | $0.08              |
| `elevenlabs-flash-v2.5`      | drafts, timing passes, bulk lines, 32 languages                        | 40,000 chars   | $0.04              |

- Flash does not normalise numbers by default: "$1,250" or "3/4" can be read badly. Write numbers, dates and units out in words for Flash, or use Multilingual v2.
- `--voice` takes a voice id; keep one voice per speaker for the whole job and write it in the brief.

## Text

Write spoken language: short sentences, light contractions, clear punctuation. The punctuation is the direction.

- A comma is a short pause, a full stop a longer one. Split a sentence where you want breath.
- Put the key word at the end of a sentence; speech stresses the end.
- Spell out names the model may misread phonetically, and test them in a short line first.
- Avoid stage directions in the text ("[excited]"): these models read them aloud or ignore them.

## Sample first

Before the batch, make the line that is hardest to perform (not the first line) and listen: pace, pauses, stress, names. Fix the text, then run the rest. Count characters before the call: the price is per character, and a call over the limit fails.

## After the call

AI speech has uneven dynamics. Before the mix: high-pass at 80 Hz, a gentle cut near 500 Hz for mud, compression about 3:1, and a de-esser at 6 to 8 kHz if it hisses. Then level the whole mix (`techniques/two-pass-loudness`).
