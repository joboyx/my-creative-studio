---
id: engines/elevenlabs-sfx
kind: engine
title: ElevenLabs Sound Effects
verified: 2026-12-03
models: [elevenlabs-sfx-v2]
sources:
  - https://elevenlabs.io/docs/api-reference/text-to-sound-effects/convert
  - https://elevenlabs.io/pricing/api
  - mycs data/models.json
---

# ElevenLabs Sound Effects

Text to a sound effect, 0.5 to 30 s, $0.12 per minute. Use it for one-shots (a whoosh, a door, a click) and short ambiences.

## Prompt

- One sound per call: `a heavy wooden door creaks open slowly, close up, dry room`.
- Say distance and room: `close up`, `far away`, `in a tiled bathroom`, `outdoors in wind`.
- For an ambience, list the layers: `quiet city street at night, distant traffic, light rain on a window`.

## Length

- mycs always sends `--seconds` (default 5), so the model does not pick a longer, dearer length. A one-shot needs 1 to 3 s.
- Place the effect with `"at"` on an `sfx` track in the mix spec; trim with `"from"` and `"to"` when it starts late.

## Known failures

- Speech in the prompt ("a man says hello") gives mumbles, not words: use `speech.generate`.
- Musical prompts give short stings at best: use `music.generate` for music.
