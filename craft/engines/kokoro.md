---
id: engines/kokoro
kind: engine
title: Kokoro speech (American English)
verified: 2026-12-03
models: [fal-kokoro-american-english]
sources:
  - https://fal.ai/models/fal-ai/kokoro/american-english/llms.txt
  - mycs data/models.json
---

# Kokoro speech (American English)

A small open text-to-speech model on fal, $0.02 per 1000 characters (each started 1000 is priced as a full 1000). Use it for scratch narration, timing passes and animatics; use `engines/elevenlabs` for narration that ships when the user's budget allows.

## Limits

- American English only. Another language comes out with an English accent or wrong.
- `--voice` takes one of: `af_heart` (default), `af_alloy`, `af_aoede`, `af_bella`, `af_jessica`, `af_kore`, `af_nicole`, `af_nova`, `af_river`, `af_sarah`, `af_sky`, `am_adam`, `am_echo`, `am_eric`, `am_fenrir`, `am_liam`, `am_michael`, `am_onyx`, `am_puck`, `am_santa` (`af_` female, `am_` male).
- Output is a WAV file. No speed or emotion control through mycs.

## Text

- Pace and pauses come only from punctuation. Write short sentences; use a full stop where you want a beat.
- Write numbers, units and abbreviations as words: the page states no text normalisation.
- Test proper names in a one-line call first.

## Known failures

- Flat delivery on long paragraphs. Split the script into one call per paragraph and leave room between them in the edit.
