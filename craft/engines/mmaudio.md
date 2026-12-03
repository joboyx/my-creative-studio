---
id: engines/mmaudio
kind: engine
title: MMAudio v2 (sound for video)
verified: 2026-12-03
models: [replicate-mmaudio-v2]
sources:
  - https://replicate.com/zsxkib/mmaudio
  - https://github.com/hkchengrex/MMAudio
  - mycs data/models.json
---

# MMAudio v2 (sound for video)

An open model that makes sound from a prompt, or foley in sync with a video clip (`--video`). On Replicate it is billed by run time (about $0.005 a run); mycs reserves a 300 s run and settles on the reported run time.

## Use

- Foley for a generated clip: `mycs run sfx.generate --model replicate-mmaudio-v2 --video <clip> --prompt "footsteps on gravel" --seconds 5`. The model answers with the clip plus sound; mycs keeps only the sound as a WAV, to place in the mix with `"at"` at the clip's start.
- Set `--seconds` to the clip length; a longer ask past the end of the clip is silence or noise.
- Without `--video` it is a cheap text-to-sound model for rough ambiences.

## Prompt

- Name the sound sources you can see: `waves on rocks, gulls far away`. The video steers the timing, the prompt the content.
- mycs sends `music` as the negative prompt, so the model does not add a score.

## Known failures

- Sound for fast cuts lags or smears across the cut; give it one shot at a time.
- Speech comes out as mumbles; never use it for voices.
- Quality falls off past about 10 s; make long ambiences in parts or loop them in the mix.
