# Clip tools

The clip tools are local tools that `mycs run <tool>` starts: ffmpeg cuts, captions drawn as images, and speech to text through `uv`. The tool runtime and registry are built; the shipped tools are listed by `mycs tools --json` (today `speech.transcribe`). Every tool run makes one file: the runtime copies it to `assets/<capability>/<asset_id>.<ext>`, appends its record to `assets.jsonl`, writes one `asset.add` and one `check` per check of the registry entry (`not_run` for a check the tool did not report), and prints one JSON line `{asset_id, path, type, cost_usd, parents, checks}`. A tool that fails records nothing.

## Sub-features

- `tools-list`: `mycs tools [--json]` lists the registry (`data/tools/<id>.json`, schema `schemas/registry.schema.json`).
- `tool-run-contract`: `mycs run <tool-id>` with options from the typed inputs (`--<name>`, `_` as `-`; an `asset` input takes an asset id and becomes a parent), plus `--slot`; `mycs run <tool-id> --help` shows the registry example.
- `tool-transcribe`: `mycs run speech.transcribe --source <video|audio asset> [--model small] [--language en]` writes a transcript JSON (`{language, duration_s, segments[{start, end, text, words[{start, end, word, prob}]}]}`, zod schema `transcript` in `src/core/schema/transcript.ts`) to `assets/speech.transcribe/<asset_id>.json` (type `text`, parent = the source) and records the measured check `covers-source`. It runs `python/transcribe.py` through `uv run --no-project --python 3.12 --with faster-whisper==1.2.1 --with av==18.1.1` (CPU, int8).
- Planned: one ID per tool (for example `tool-cut`, `tool-captions`).

## How to get to it (user POV)

- `mycs tools` or `mycs tools --json`.
- `mycs run <tool-id> --<input> <value> … [--slot <slot>]` in the project folder.

## Driving it with drive.mjs

Preconditions:

- The `media tools` capability is available (`npm run setup:check` shows `✓ ffmpeg` and `✓ ffprobe`; `uv` for speech to text).

- **Registry.** Run `tools --json`. Stdout lists each shipped entry (`speech.transcribe` with the check `covers-source`); each tool task adds its entry and proves it here.
- **Tool run (per tool, when it ships).** Make the input media in the scratch project with ffmpeg's `lavfi` test sources (no downloaded or private media), for example `ffmpeg -f lavfi -i testsrc2=duration=5:size=1280x720:rate=30 -f lavfi -i sine=duration=5 -shortest sources/test.mp4`, then `asset add sources/test.mp4 --licence public-domain --source "test"` (see [assets-and-checks.md](./assets-and-checks.md)). Run `run <tool> --<input> <asset_id> …`. Stdout is the contract line; `parents` holds the input asset id; `checks` lists every registry check with its verdict. Prove the output with `ffprobe -v error -show_format -show_streams -of json <path>` (duration, size, streams), the record in `assets.jsonl` and the `asset.add` and `check` lines in `events.jsonl`. Keep the ffprobe JSON in `evidence/`.

### speech.transcribe

Preconditions: `uv` on PATH (`doctor --json` has `"id":"uv","status":"ok"`) and macOS `say` to make the speech (no downloaded or private media). The first run downloads the Python packages (uv cache) and the model (Hugging Face cache); later runs are offline.

- **Speech clip.** `say -o <evidence>/speech.aiff "<about 90 words of text>"` (about 30 s), then `ffmpeg -v error -f lavfi -i testsrc2=size=640x360:rate=25 -i <evidence>/speech.aiff -shortest -c:v libx264 -c:a aac <project>/sources/talk.mp4`, then `asset add sources/talk.mp4 --licence public-domain --source "made with say"`.
- **Transcribe.** Run `run speech.transcribe --source <asset_id>`. Exit 0; stdout `{"asset_id":"as_…","path":"assets/speech.transcribe/as_….json","type":"text","cost_usd":0,"parents":["<source id>"],"checks":[{…,"name":"covers-source","verdict":"pass"}]}`; stderr holds only helper lines (uv, ctranslate2 warnings). The `check` event has `"metric":"speech_coverage","value":0.88,"threshold":0.5,"evidence":"last word ends at 26.8 s of 26.935 s; segments cover 88% of the source"` (values from a 27 s clip).
- **Word times.** Copy the transcript to `evidence/`. Check the text against what `say` spoke, and `duration_s` against the audio stream (`ffprobe -v error -show_entries stream=codec_type,duration -of compact <talk.mp4>`). Spot-check 3 word times: `ffmpeg -i <evidence>/speech.aiff -af silencedetect=noise=-40dB:d=0.25 -f null -` lists the pauses; the first word after a pause starts within about 0.1 s of its `silence_end`.
- **First-run notice.** With `HF_HOME=<dir>/hf` (an empty model cache) run `run speech.transcribe --source <asset_id> --model tiny`. Before the download, stderr has `speech.transcribe: downloading the faster-whisper model tiny (78 MB) once; later runs use the Hugging Face cache`; stdout has only the contract line. Remove `<dir>/hf` before `down`.
- **No uv.** With PATH holding only a `node` link, `/usr/bin` and `/bin`, run `run speech.transcribe --source <asset_id>`. Exit 1; stderr `{"error":"uv is not installed: speech.transcribe runs faster-whisper through uv","hint":"install uv (…); mycs doctor prints the install command for this machine"}`; no new event.
- **Wrong source.** A text asset as `--source` is exit 1 `speech.transcribe needs a video or audio asset; as_… is text`, with nothing recorded.

## Gotchas

- The runtime itself is proven through a fake tool that exists only in the test bundle `dist/test/mycs.mjs` (`test/cli-tools.test.ts`). In that bundle `speech.transcribe` runs with a fake speech-to-text runner (`test/fixtures/fake-tool/fake-transcribe.ts`), so the default tests need no uv and download no model; `MYCS_SLOW=1 npm test` also runs the real helper on a clip spoken by `say` (skipped without `say` or uv). Report each other tool path as not verified until its tool exists.
- `duration_s` is the decoded audio length, which can be shorter than the container duration (a video stream that runs past the audio).
- faster-whisper word ends often fall up to about 0.25 s before the pause that follows; compare word starts with `silence_end`, not word ends with `silence_start`.
