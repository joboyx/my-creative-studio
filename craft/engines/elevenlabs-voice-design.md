---
id: engines/elevenlabs-voice-design
kind: engine
title: ElevenLabs Voice Design
verified: 2026-12-03
models: [elevenlabs-voice-design-v2]
sources:
  - https://elevenlabs.io/docs/api-reference/text-to-voice/design
  - https://elevenlabs.io/docs/api-reference/text-to-voice/create
  - mycs data/models.json
---

# ElevenLabs Voice Design

Makes a new voice from a description. mycs saves the first of the three previews as a voice of the account: the asset is that preview, and `settings.voice_id` in its record is the id for `speech.generate --model elevenlabs-multilingual-v2 --voice <voice_id>`.

## Description (`--prompt`)

- Age, gender, accent, tone, pace, and the recording: `a calm woman in her fifties, soft Irish accent, slow and warm, close to the mic in a quiet room`.
- One voice, one mood. A list of moods gives an average of them.
- Say `studio quality` or `close to the mic` unless the voice should sound like a phone or a radio.

## Preview text (`--text`)

- 100 to 1000 characters. Write a line in the style of the real script, so the preview shows the voice where it will be used.
- The bill is for the preview text; mycs reserves it three times at the Multilingual speech rate, an estimate (no separate rate is published).

## Known failures

- Each design saves a voice on the account; the account has a voice limit. Remove voices you do not keep on the ElevenLabs site.
- An accent the description names can drift on words the preview text does not have. Check a real line with `speech.generate` before the full script.
