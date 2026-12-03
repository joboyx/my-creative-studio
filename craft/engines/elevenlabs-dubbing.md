---
id: engines/elevenlabs-dubbing
kind: engine
title: ElevenLabs Dubbing
verified: 2026-12-03
models: [elevenlabs-dubbing]
sources:
  - https://elevenlabs.io/docs/api-reference/dubbing/create
  - https://elevenlabs.io/pricing/api
  - mycs data/models.json
---

# ElevenLabs Dubbing

Translates the speech of an audio or video asset into another language and speaks it with voices like the speakers'. The output is the dubbed audio; put it in the mix in place of the original voice track.

## Cost

- Billed per minute of the source for each language: $0.33, $0.50 or $2.20 per minute by model. mycs reserves $2.20 per started minute of the source, the highest. A 90 s source reserves $4.40 per language.
- Dub the final cut, not the raw source: every minute you cut first is a minute you do not pay for.

## Source

- Give it the voice alone when you have it (the `vocals` stem of `audio.separate`, or the clean voice track): music and effects under the speech make the translation and the voice clone worse.
- Keep one speaker per stretch where you can; overlapping speakers dub badly.

## Check

- The dub is about as long as the source, but lines can run longer in a wordier language. The `duration` check allows 1 s; a fail means re-time the cut or shorten the script.
- Listen to names, numbers and brand words; transcribe the dub with `speech.transcribe` to read them.
