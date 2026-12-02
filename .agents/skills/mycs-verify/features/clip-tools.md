# Clip tools

**Not built yet.** The clip tools are local tools that `mycs run <tool>` starts: ffmpeg cuts, captions drawn as images, and speech to text through `uv`. The task that builds them fills in this file and moves the proof from "planned" to a recipe.

## Sub-features

- Planned: one ID per tool (for example `tool-cut`, `tool-captions`, `tool-transcribe`).

## How to get to it (user POV)

- Planned: `mycs run <tool> …` in the project folder.

## Driving it with drive.mjs

Preconditions:

- Planned: the `media tools` capability is available (`npm run setup:check` shows `✓ ffmpeg` and `✓ ffprobe`; `uv` for speech to text).

- **Planned proof.** Make the input media in the scratch project with ffmpeg's `lavfi` test sources (no downloaded or private media), for example `ffmpeg -f lavfi -i testsrc2=duration=5:size=1280x720:rate=30 -f lavfi -i sine=duration=5 -shortest sources/test.mp4`. Run `mycs run <tool>` through `node $D run <dir> -- run <tool> …`, then prove the output with `ffprobe -v error -show_format -show_streams -of json <output>` (duration, size, streams) and the event in `events.jsonl`. Keep the ffprobe JSON in `evidence/`.

## Gotchas

- Until `mycs run <tool>` exists, report every tool path as not verified.
