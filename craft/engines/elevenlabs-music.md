---
id: engines/elevenlabs-music
kind: engine
title: ElevenLabs Music
verified: 2026-12-03
models: [replicate-elevenlabs-music, elevenlabs-music-v1]
sources:
  - https://replicate.com/elevenlabs/music
  - https://elevenlabs.io/docs/api-reference/music/compose
  - https://elevenlabs.io/pricing/api
  - mycs data/models.json
---

# ElevenLabs Music

Text-to-music for beds under a voice-over. mycs always asks for an instrumental (`force_instrumental`), so no sung words fight the voice. Two routes to the same model family: `replicate-elevenlabs-music` ($8.30 per 1000 s, 5 to 300 s, WAV) and `elevenlabs-music-v1` direct ($0.15 per minute, 3 to 600 s, MP3).

## Prompt

- Name genre, mood, tempo in BPM, and two or three instruments: `warm lo-fi hip hop, 85 bpm, soft Rhodes keys, brushed drums, no lead melody`.
- Ask for "no lead melody" or "background" for a bed under speech: a busy top line competes with the voice even after ducking.
- Say the shape when the edit needs it: `gentle intro, steady middle, soft ending`.
- Leave out artist and song names; the provider can refuse them.

## Length

- Ask for the length the mix needs plus 2 s, then trim or fade in `audio.mix`. A 30 s cut needs `--seconds 32`.
- A long bed for a loop: ask for 30 to 60 s and set `"loop": true` on its mix track; the loop point is a hard cut, so pick a bed without a strong ending or fade it.

## Cost tips

- Check the bed at 15 s first when the style is new; the price is per second.
- `audio.beats` on the bed gives cut points for the edit at no cost.

## Known failures

- The made length can differ from the ask by up to a second; the `duration` check allows 1 s.
- A prompt with a genre and no instruments can come back with vocals-like synths; name the instruments.
