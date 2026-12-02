# Clip tools

The clip tools are local tools that `mycs run <tool>` starts: ffmpeg cuts and measurements, contact sheets, speech to text through `uv`, captions drawn as images, and platform delivery. `mycs tools --json` lists the shipped tools. Every tool run makes one file: the runtime copies it to `assets/<capability>/<asset_id>.<ext>`, appends its record to `assets.jsonl`, writes one `asset.add` and one `check` per check of the registry entry (`not_run` for a check the tool did not report), and prints one JSON line `{asset_id, path, type, cost_usd, parents, checks}`. A tool that fails records nothing. The measured checks of the ffmpeg tools use the thresholds of `data/checks/social-9x16.json`; a `checks` entry `"social-9x16.<threshold>": <number>` in the settings replaces one (an unknown threshold name is exit 1).

## Sub-features

- `tools-list`: `mycs tools [--json]` lists the registry (`data/tools/<id>.json`, schema `schemas/registry.schema.json`): `captions.burn`, `captions.make`, `deliver.platform`, `frames.contact`, `speech.transcribe`, `video.cut`, `video.probe`.
- `tool-run-contract`: `mycs run <tool-id>` with options from the typed inputs (`--<name>`, `_` as `-`; an `asset` input takes an asset id and becomes a parent), plus `--slot`; `mycs run <tool-id> --help` shows the registry example.
- `tool-cut`: `video.cut` cuts `--in`–`--out` seconds of a source into a 1080x1920 H.264 and AAC clip with faststart, cropped from the largest 9:16 window centred at `--crop-x` (a fraction of the source width, default 0.5). Checks: `duration` (within one frame of `out - in`), `size`, `black_frames`, `audio`. An `--out` past the end of the source is exit 1.
- `tool-probe`: `video.probe` measures a video and writes a JSON report (`assets/video.measure/<id>.json`, parent = the probed asset); the checks are on the report: `duration`, `size`, `fps`, `black_frames`, `frozen_frames`, `silence`, `loudness` (LUFS, −14 ±1), `true_peak` (dBTP, ≤ −1). A check with no stream to measure is `not_run`.
- `tool-contact`: `frames.contact` makes a PNG sheet of `--count` frames (default 3, 1 to 12) at even steps through a video, each fitted in 640 pixels, up to 4 per row, for a `looked` check.
- `checks-profile`: the settings `checks` key overrides a threshold of `social-9x16`.
- `tool-transcribe`: `mycs run speech.transcribe --source <video|audio asset> [--model small] [--language en]` writes a transcript JSON (`{language, duration_s, segments[{start, end, text, words[{start, end, word, prob}]}]}`, zod schema `transcript` in `src/core/schema/transcript.ts`) to `assets/speech.transcribe/<asset_id>.json` (type `text`, parent = the source) and records the measured check `covers-source`. It runs `python/transcribe.py` through `uv run --no-project --python 3.12 --with faster-whisper==1.2.1 --with av==18.1.1` (CPU, int8).
- `tool-captions-make`: `mycs run captions.make --clip <clip> --transcript <transcript> [--in <s> --out <s>]` writes a caption plan JSON (zod schema `captionPlan` in `src/core/schema/caption-plan.ts`) to `assets/captions.plan/<id>.json` (type `text`, parents = clip and transcript). `--in`/`--out` default to the `in`/`out` of a `video.cut` clip. The words whose middle is inside the clip move to the clip timeline; a line breaks at a new segment, a pause of 0.6 s or more, or past `caption_max_chars` (24); a line stays up at least `caption_min_s` (0.8 s) when room allows, and gaps under 0.3 s are closed. Each line is drawn once (resvg, bundled IBM Plex Sans Bold, 64 px at 1080 wide, baseline at 70% of the height, centred in the safe zone) to measure its `box`. Checks: `within_clip`, `min_on_screen`, `chars_per_line`, `safe_zone` (the `social-9x16` safe zone, also overridable with the `checks` setting).
- `tool-captions-burn`: `mycs run captions.burn --clip <clip> --plan <plan> --deliverable <name>` draws each caption state (the line with the spoken word in yellow `#FFD60A`, white text, black outline) to a transparent PNG of the whole frame, joins them as one image layer with ffmpeg's concat demuxer (durations from the word times) and composites it with one `overlay` (no libass, no drawtext). The video is H.264 again, the audio copied. The output is an asset (`assets/video.captions/<id>.mp4`, parents = clip and plan) and the next version of the deliverable (`renders/<deliverable>/v<N>.mp4`, a `version.add` by `studio`); the contract line has `"version":{"deliverable","version","path"}`. Checks: `duration` (within one frame of the clip), `size`, `captions_visible` (at the middle of up to 6 lines, the mean grey difference to the plain clip inside the line box is over 4). A plan made for another clip is exit 1.
- `tool-deliver`: `mycs run deliver.platform --source <video> --platform reels|shorts|tiktok --deliverable <name>` encodes for a preset of `data/platforms.json` (size, fps cap, duration cap, H.264 and AAC bit rate caps, 48 kHz, −14 LUFS ±1, true peak ≤ −1 dBTP): scale and pad to the size, cap the frame rate, two-pass `loudnorm` (measure, then linear gain to −14 LUFS with a −1.5 dBTP ceiling). The output is an asset (`assets/deliver.platform/<id>.mp4`) and the file `deliver/<platform>/<deliverable>.mp4` (contract `"delivered"`). Checks: `size`, `duration`, `fps`, `video`, `audio`, `loudness`, `true_peak`. While a check blocks delivery it is refused with exit 3 `delivery_blocked` (the rule of `mycs end`, `checkDelivery`) before any work. A delivered file is never replaced (exit 1); a source longer than the preset cap is exit 1.

## How to get to it (user POV)

- `mycs tools` or `mycs tools --json`.
- `mycs run video.cut --source <asset_id> --in <s> --out <s> [--crop-x 0..1] [--slot <slot>]`.
- `mycs run video.probe --source <asset_id>`.
- `mycs run frames.contact --source <asset_id> [--count 3]`.
- `mycs run speech.transcribe --source <asset_id> [--model small] [--language en]`.
- `mycs run captions.make --clip <clip_id> --transcript <transcript_id>`.
- `mycs run captions.burn --clip <clip_id> --plan <plan_id> --deliverable clip-1`.
- `mycs run deliver.platform --source <version_asset_id> --platform reels --deliverable clip-1`.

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

### captions.make, captions.burn and deliver.platform

Preconditions: the speech clip and its transcript from the `speech.transcribe` recipe above (a `say` source, at least 640x360, so the cut has speech).

- **Cut.** `run video.cut --source <source_id> --in 2 --out 14 --slot clip-1`; all 4 checks `pass`.
- **Plan.** `run captions.make --clip <clip_id> --transcript <transcript_id>`. Exit 0; `"path":"assets/captions.plan/as_….json"`, parents `[clip, transcript]`, `within_clip`, `min_on_screen`, `chars_per_line`, `safe_zone` all `pass`. Copy the plan to `evidence/`; its `lines` hold the spoken words on the clip timeline (0 at `--in`), each at most 24 characters, each `box` inside `safe_zone`.
- **Burn.** `run captions.burn --clip <clip_id> --plan <plan_id> --deliverable clip-1`. Exit 0; `"version":{"deliverable":"clip-1","version":1,"path":"renders/clip-1/v1.mp4"}`; `duration`, `size`, `captions_visible` `pass` (the `check` event evidence lists the grey difference per sampled line, tens against a threshold of 4). `status --json` shows the version.
- **Look.** Extract one frame at the middle of a word of a plan line: `ffmpeg -v error -ss <t> -i <project>/renders/clip-1/v1.mp4 -frames:v 1 <evidence>/caption-frame.png`, and open it: the line is readable, inside the safe zone (above the bottom 20%, clear of the right 12%), the spoken word in yellow. A frame at a time with no line shows no text.
- **Blocked delivery.** `check record --asset <version_asset_id> --kind looked --name framing --verdict fail`, then `run deliver.platform --source <version_asset_id> --platform reels --deliverable clip-1`: exit 3, `{"refused":true,"code":"delivery_blocked","message":"Checks block delivery, so no file can be delivered to a platform: framing ck_… (fail). …"}`; no `deliver/reels/` and no new event.
- **Deliver.** `check record --id <check_id> … --verdict pass`, then the same deliver: exit 0, `"delivered":"deliver/reels/clip-1.mp4"`, all 7 checks `pass`. Prove the file: `ffprobe` shows h264 1080x1920 at ≤ 30 fps and aac 48000 Hz; `ffmpeg -i <file> -af ebur128=peak=true -f null -` ends with `I: -14.x LUFS` (±1) and a true peak at most −1 dBFS. Run the deliver again: exit 1, `deliver/reels/clip-1.mp4 exists: a delivered file is never replaced`.

## Gotchas

- `video.probe` checks against the vertical social profile, so a probe of a 16:9 source fails `size` and usually `loudness`. Those checks are on the report asset, which has no slot, so they are information only: they show in `status` and never block `end`. A probe run with `--slot` makes the report a take, and then its failed checks block.
- The runtime itself is also proven through a fake tool that exists only in the test bundle `dist/test/mycs.mjs` (`test/cli-tools.test.ts`). In that bundle `speech.transcribe` runs with a fake speech-to-text runner (`test/fixtures/fake-tool/fake-transcribe.ts`), so the default tests need no uv and download no model; `MYCS_SLOW=1 npm test` also runs the real helper on a clip spoken by `say` (skipped without `say` or uv).
- `duration_s` is the decoded audio length, which can be shorter than the container duration (a video stream that runs past the audio).
- The caption tools load `@resvg/resvg-js` (a native module, external to the bundle) from `node_modules` beside `dist/` and the font from `data/fonts/`; the tests run them through `dist/mycs.mjs`, so a broken bundle path fails `npm test`.
- The checks of a `deliver.platform` output are on an asset with no slot and no version, so they are information only and do not block `end`; the delivery rule runs before the encode, on the checks of the takes and versions.
- faster-whisper word ends often fall up to about 0.25 s before the pause that follows; compare word starts with `silence_end`, not word ends with `silence_start`.
