# Clip tools

The clip tools are local tools that `mycs run <tool>` starts: ffmpeg cuts and measurements, contact sheets, speech to text through `uv`, and later captions drawn as images. `mycs tools --json` lists the shipped tools. Every tool run makes one file: the runtime copies it to `assets/<capability>/<asset_id>.<ext>`, appends its record to `assets.jsonl`, writes one `asset.add` and one `check` per check of the registry entry (`not_run` for a check the tool did not report), and prints one JSON line `{asset_id, path, type, cost_usd, parents, checks}`. A tool that fails records nothing. The measured checks of the ffmpeg tools use the thresholds of `data/checks/social-9x16.json`; a `checks` entry `"social-9x16.<threshold>": <number>` in the settings replaces one (an unknown threshold name is exit 1).

## Sub-features

- `tools-list`: `mycs tools [--json]` lists the registry (`data/tools/<id>.json`, schema `schemas/registry.schema.json`): `frames.contact`, `speech.transcribe`, `video.cut`, `video.probe`.
- `tool-run-contract`: `mycs run <tool-id>` with options from the typed inputs (`--<name>`, `_` as `-`; an `asset` input takes an asset id and becomes a parent), plus `--slot`; `mycs run <tool-id> --help` shows the registry example.
- `tool-cut`: `video.cut` cuts `--in`–`--out` seconds of a source into a 1080x1920 H.264 and AAC clip with faststart, cropped from the largest 9:16 window centred at `--crop-x` (a fraction of the source width, default 0.5). Checks: `duration` (within one frame of `out - in`), `size`, `black_frames`, `audio`. An `--out` past the end of the source is exit 1.
- `tool-probe`: `video.probe` measures a video and writes a JSON report (`assets/video.measure/<id>.json`, parent = the probed asset); the checks are on the report: `duration`, `size`, `fps`, `black_frames`, `frozen_frames`, `silence`, `loudness` (LUFS, −14 ±1), `true_peak` (dBTP, ≤ −1). A check with no stream to measure is `not_run`.
- `tool-contact`: `frames.contact` makes a PNG sheet of `--count` frames (default 3, 1 to 12) at even steps through a video, each fitted in 640 pixels, up to 4 per row, for a `looked` check.
- `checks-profile`: the settings `checks` key overrides a threshold of `social-9x16`.
- `tool-transcribe`: `mycs run speech.transcribe --source <video|audio asset> [--model small] [--language en]` writes a transcript JSON (`{language, duration_s, segments[{start, end, text, words[{start, end, word, prob}]}]}`, zod schema `transcript` in `src/core/schema/transcript.ts`) to `assets/speech.transcribe/<asset_id>.json` (type `text`, parent = the source) and records the measured check `covers-source`. It runs `python/transcribe.py` through `uv run --no-project --python 3.12 --with faster-whisper==1.2.1 --with av==18.1.1` (CPU, int8).
- Planned: `tool-captions`.

## How to get to it (user POV)

- `mycs tools` or `mycs tools --json`.
- `mycs run video.cut --source <asset_id> --in <s> --out <s> [--crop-x 0..1] [--slot <slot>]`.
- `mycs run video.probe --source <asset_id>`.
- `mycs run frames.contact --source <asset_id> [--count 3]`.
- `mycs run speech.transcribe --source <asset_id> [--model small] [--language en]`.

## Driving it with drive.mjs

Preconditions:

- The `media tools` capability is available (`npm run setup:check` shows `✓ ffmpeg` and `✓ ffprobe`; `uv` for speech to text).
- A fresh `up` folder with `run start --title "Clip proof" --size quick` done.

- **Registry.** Run `tools --json`. Stdout lists `frames.contact`, `speech.transcribe` (check `covers-source`), `video.cut` and `video.probe` with their inputs and checks.

### video.cut, video.probe and frames.contact

Preconditions: a 16:9 source made with ffmpeg's `lavfi` test sources in the scratch project (no downloaded or private media): `ffmpeg -v error -f lavfi -i testsrc2=duration=12:size=1280x720:rate=30 -f lavfi -i sine=frequency=440:duration=12 -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest <project>/sources/talk.mp4`, then `asset add sources/talk.mp4 --licence public-domain --source "lavfi test source"` (see [assets-and-checks.md](./assets-and-checks.md)).

- **Cut.** Run `run video.cut --source <source_id> --in 2.5 --out 9.5 --slot clip-1`. Stdout is the contract line: `"path":"assets/video.edit/<id>.mp4"`, `"parents":["<source_id>"]`, and `duration`, `size`, `black_frames`, `audio` all `pass`. Prove the clip with `ffprobe -v error -show_format -show_streams -of json <project>/<path>`: h264 1080x1920, aac, duration 7.0 (± one frame). Keep the ffprobe JSON in `evidence/`. Play it (or extract one frame) to see it is a vertical crop of the test pattern.
- **Crop shift.** Run the cut again with `--crop-x 0` and `--crop-x 1`; one frame of each shows the left and the right part of the source.
- **Probe.** Run `run video.probe --source <source_id>`. Stdout has 8 checks; on the 16:9 source `size` is `fail` (1280x720 against 1080x1920) and `loudness` is `fail` (a default-level sine is about −21.8 LUFS). The `check` lines in `events.jsonl` hold each `value` and `threshold`; the report file holds the raw measurements. `status --json` has no probe check under `delivery_blockers` (the report is no take), and with no other failed check `end` is exit 0.
- **Contact sheet.** Run `run frames.contact --source <clip_id>`. Stdout `"type":"image"`; the PNG is 1080x640 (3 frames of 360x640). Open it and record `check record --asset <clip_id> --kind looked --name framing --verdict pass|fail`.
- **Threshold override.** Write `{"checks":{"social-9x16.loudness_lufs":-22}}` to the scratch `home/settings.json` and probe again: `loudness` is `pass` with `"threshold":"-22 ±1"`.
- **Proof.** `node $D capture <dir>`; `events.jsonl` has one `asset.add` and one `check` per registry check for each tool run (`"by":"studio"`). Copy `assets.jsonl` and the probe report into `evidence/` before `down`.

### speech.transcribe

Preconditions: `uv` on PATH (`doctor --json` has `"id":"uv","status":"ok"`) and macOS `say` to make the speech (no downloaded or private media). The first run downloads the Python packages (uv cache) and the model (Hugging Face cache); later runs are offline.

- **Speech clip.** `say -o <evidence>/speech.aiff "<about 90 words of text>"` (about 30 s), then `ffmpeg -v error -f lavfi -i testsrc2=size=640x360:rate=25 -i <evidence>/speech.aiff -shortest -c:v libx264 -c:a aac <project>/sources/talk.mp4`, then `asset add sources/talk.mp4 --licence public-domain --source "made with say"`.
- **Transcribe.** Run `run speech.transcribe --source <asset_id>`. Exit 0; stdout `{"asset_id":"as_…","path":"assets/speech.transcribe/as_….json","type":"text","cost_usd":0,"parents":["<source id>"],"checks":[{…,"name":"covers-source","verdict":"pass"}]}`; stderr holds only helper lines (uv, ctranslate2 warnings). The `check` event has `"metric":"speech_coverage","value":0.88,"threshold":0.5,"evidence":"last word ends at 26.8 s of 26.935 s; segments cover 88% of the source"` (values from a 27 s clip).
- **Word times.** Copy the transcript to `evidence/`. Check the text against what `say` spoke, and `duration_s` against the audio stream (`ffprobe -v error -show_entries stream=codec_type,duration -of compact <talk.mp4>`). Spot-check 3 word times: `ffmpeg -i <evidence>/speech.aiff -af silencedetect=noise=-40dB:d=0.25 -f null -` lists the pauses; the first word after a pause starts within about 0.1 s of its `silence_end`.
- **First-run notice.** With `HF_HOME=<dir>/hf` (an empty model cache) run `run speech.transcribe --source <asset_id> --model tiny`. Before the download, stderr has `speech.transcribe: downloading the faster-whisper model tiny (78 MB) once; later runs use the Hugging Face cache`; stdout has only the contract line. Remove `<dir>/hf` before `down`.
- **No uv.** With PATH holding only a `node` link, `/usr/bin` and `/bin`, run `run speech.transcribe --source <asset_id>`. Exit 1; stderr `{"error":"uv is not installed: speech.transcribe runs faster-whisper through uv","hint":"install uv (…); mycs doctor prints the install command for this machine"}`; no new event.
- **Wrong source.** A text asset as `--source` is exit 1 `speech.transcribe needs a video or audio asset; as_… is text`, with nothing recorded.

## Gotchas

- `video.probe` checks against the vertical social profile, so a probe of a 16:9 source fails `size` and usually `loudness`. Those checks are on the report asset, which has no slot, so they are information only: they show in `status` and never block `end`. A probe run with `--slot` makes the report a take, and then its failed checks block.
- The runtime itself is also proven through a fake tool that exists only in the test bundle `dist/test/mycs.mjs` (`test/cli-tools.test.ts`). In that bundle `speech.transcribe` runs with a fake speech-to-text runner (`test/fixtures/fake-tool/fake-transcribe.ts`), so the default tests need no uv and download no model; `MYCS_SLOW=1 npm test` also runs the real helper on a clip spoken by `say` (skipped without `say` or uv).
- `duration_s` is the decoded audio length, which can be shorter than the container duration (a video stream that runs past the audio).
- faster-whisper word ends often fall up to about 0.25 s before the pause that follows; compare word starts with `silence_end`, not word ends with `silence_start`.
