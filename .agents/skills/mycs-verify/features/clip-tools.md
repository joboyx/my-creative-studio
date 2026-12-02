# Clip tools

The clip tools are local tools that `mycs run <tool>` starts: ffmpeg cuts, captions drawn as images, and speech to text through `uv`. The tool runtime and registry are built; **no tool ships yet**, so `mycs tools --json` prints `{"tools":[]}`. Every tool run makes one file: the runtime copies it to `assets/<capability>/<asset_id>.<ext>`, appends its record to `assets.jsonl`, writes one `asset.add` and one `check` per check of the registry entry (`not_run` for a check the tool did not report), and prints one JSON line `{asset_id, path, type, cost_usd, parents, checks}`. A tool that fails records nothing.

## Sub-features

- `tools-list`: `mycs tools [--json]` lists the registry (`data/tools/<id>.json`, schema `schemas/registry.schema.json`).
- `tool-run-contract`: `mycs run <tool-id>` with options from the typed inputs (`--<name>`, `_` as `-`; an `asset` input takes an asset id and becomes a parent), plus `--slot`; `mycs run <tool-id> --help` shows the registry example.
- Planned: one ID per tool (for example `tool-cut`, `tool-captions`, `tool-transcribe`).

## How to get to it (user POV)

- `mycs tools` or `mycs tools --json`.
- `mycs run <tool-id> --<input> <value> … [--slot <slot>]` in the project folder.

## Driving it with drive.mjs

Preconditions:

- The `media tools` capability is available (`npm run setup:check` shows `✓ ffmpeg` and `✓ ffprobe`; `uv` for speech to text).

- **Registry.** Run `tools --json`. Today stdout is `{"tools":[]}`; each tool task adds its entry and proves it here.
- **Tool run (per tool, when it ships).** Make the input media in the scratch project with ffmpeg's `lavfi` test sources (no downloaded or private media), for example `ffmpeg -f lavfi -i testsrc2=duration=5:size=1280x720:rate=30 -f lavfi -i sine=duration=5 -shortest sources/test.mp4`, then `asset add sources/test.mp4 --licence public-domain --source "test"` (see [assets-and-checks.md](./assets-and-checks.md)). Run `run <tool> --<input> <asset_id> …`. Stdout is the contract line; `parents` holds the input asset id; `checks` lists every registry check with its verdict. Prove the output with `ffprobe -v error -show_format -show_streams -of json <path>` (duration, size, streams), the record in `assets.jsonl` and the `asset.add` and `check` lines in `events.jsonl`. Keep the ffprobe JSON in `evidence/`.

## Gotchas

- The runtime itself is proven through a fake tool that exists only in the test bundle `dist/test/mycs.mjs` (`test/cli-tools.test.ts`); `bin/mycs` has no tool to drive until a tool task ships one. Report each tool path as not verified until its tool exists.
