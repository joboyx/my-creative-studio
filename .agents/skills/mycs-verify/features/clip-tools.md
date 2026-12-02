# Clip tools

The clip tools are local tools that `mycs run <tool>` starts: ffmpeg cuts and measurements, contact sheets, and later captions drawn as images and speech to text through `uv`. Every tool run makes one file: the runtime copies it to `assets/<capability>/<asset_id>.<ext>`, appends its record to `assets.jsonl`, writes one `asset.add` and one `check` per check of the registry entry (`not_run` for a check the tool did not report), and prints one JSON line `{asset_id, path, type, cost_usd, parents, checks}`. A tool that fails records nothing. The measured checks use the thresholds of `data/checks/social-9x16.json`; a `checks` entry `"social-9x16.<threshold>": <number>` in the settings replaces one (an unknown threshold name is exit 1).

## Sub-features

- `tools-list`: `mycs tools [--json]` lists the registry (`data/tools/<id>.json`, schema `schemas/registry.schema.json`): `frames.contact`, `video.cut`, `video.probe`.
- `tool-run-contract`: `mycs run <tool-id>` with options from the typed inputs (`--<name>`, `_` as `-`; an `asset` input takes an asset id and becomes a parent), plus `--slot`; `mycs run <tool-id> --help` shows the registry example.
- `tool-cut`: `video.cut` cuts `--in`–`--out` seconds of a source into a 1080x1920 H.264 and AAC clip with faststart, cropped from the largest 9:16 window centred at `--crop-x` (a fraction of the source width, default 0.5). Checks: `duration` (within one frame of `out - in`), `size`, `black_frames`, `audio`. An `--out` past the end of the source is exit 1.
- `tool-probe`: `video.probe` measures a video and writes a JSON report (`assets/video.measure/<id>.json`, parent = the probed asset); the checks are on the report: `duration`, `size`, `fps`, `black_frames`, `frozen_frames`, `silence`, `loudness` (LUFS, −14 ±1), `true_peak` (dBTP, ≤ −1). A check with no stream to measure is `not_run`.
- `tool-contact`: `frames.contact` makes a PNG sheet of `--count` frames (default 3, 1 to 12) at even steps through a video, each fitted in 640 pixels, up to 4 per row, for a `looked` check.
- `checks-profile`: the settings `checks` key overrides a threshold of `social-9x16`.
- Planned: `tool-captions`, `tool-transcribe`.

## How to get to it (user POV)

- `mycs tools` or `mycs tools --json`.
- `mycs run video.cut --source <asset_id> --in <s> --out <s> [--crop-x 0..1] [--slot <slot>]`.
- `mycs run video.probe --source <asset_id>`.
- `mycs run frames.contact --source <asset_id> [--count 3]`.

## Driving it with drive.mjs

Preconditions:

- The `media tools` capability is available (`npm run setup:check` shows `✓ ffmpeg` and `✓ ffprobe`; `uv` for speech to text).
- A fresh `up` folder with `run start --title "Clip proof" --size quick` done.
- A 16:9 source made with ffmpeg's `lavfi` test sources in the scratch project (no downloaded or private media): `ffmpeg -v error -f lavfi -i testsrc2=duration=12:size=1280x720:rate=30 -f lavfi -i sine=frequency=440:duration=12 -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest <project>/sources/talk.mp4`, then `asset add sources/talk.mp4 --licence public-domain --source "lavfi test source"` (see [assets-and-checks.md](./assets-and-checks.md)).

- **Registry.** Run `tools --json`. Stdout lists `frames.contact`, `video.cut` and `video.probe` with their inputs and checks.
- **Cut.** Run `run video.cut --source <source_id> --in 2.5 --out 9.5 --slot clip-1`. Stdout is the contract line: `"path":"assets/video.edit/<id>.mp4"`, `"parents":["<source_id>"]`, and `duration`, `size`, `black_frames`, `audio` all `pass`. Prove the clip with `ffprobe -v error -show_format -show_streams -of json <project>/<path>`: h264 1080x1920, aac, duration 7.0 (± one frame). Keep the ffprobe JSON in `evidence/`. Play it (or extract one frame) to see it is a vertical crop of the test pattern.
- **Crop shift.** Run the cut again with `--crop-x 0` and `--crop-x 1`; one frame of each shows the left and the right part of the source.
- **Probe.** Run `run video.probe --source <source_id>`. Stdout has 8 checks; on the 16:9 source `size` is `fail` (1280x720 against 1080x1920) and `loudness` is `fail` (a default-level sine is about −21.8 LUFS). The `check` lines in `events.jsonl` hold each `value` and `threshold`; the report file holds the raw measurements. `status --json` has no probe check under `delivery_blockers` (the report is no take), and with no other failed check `end` is exit 0.
- **Contact sheet.** Run `run frames.contact --source <clip_id>`. Stdout `"type":"image"`; the PNG is 1080x640 (3 frames of 360x640). Open it and record `check record --asset <clip_id> --kind looked --name framing --verdict pass|fail`.
- **Threshold override.** Write `{"checks":{"social-9x16.loudness_lufs":-22}}` to the scratch `home/settings.json` and probe again: `loudness` is `pass` with `"threshold":"-22 ±1"`.
- **Proof.** `node $D capture <dir>`; `events.jsonl` has one `asset.add` and one `check` per registry check for each tool run (`"by":"studio"`). Copy `assets.jsonl` and the probe report into `evidence/` before `down`.

## Gotchas

- `video.probe` checks against the vertical social profile, so a probe of a 16:9 source fails `size` and usually `loudness`. Those checks are on the report asset, which has no slot, so they are information only: they show in `status` and never block `end`. A probe run with `--slot` makes the report a take, and then its failed checks block.
- The runtime itself is also proven through a fake tool that exists only in the test bundle `dist/test/mycs.mjs` (`test/cli-tools.test.ts`).
