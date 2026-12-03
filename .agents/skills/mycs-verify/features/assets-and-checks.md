# Assets and checks

The agent brings a source file into the project with its rights, records checks on assets, picks or rejects takes and records versions of a deliverable. Every file is copied, never moved or overwritten: a source goes to `assets/source/<asset_id>.<ext>`, a version to `renders/<deliverable>/v<N>.<ext>`. A check that did not run is `not_run`, never `pass`, and blocks delivery until the user accepts it. A `standard` or `full` run cannot open the final gate before a `reviewed` check exists (refusal `review_missing`).

## Sub-features

- `asset-add` copies a source into `assets/source/`, appends its record to `assets.jsonl` (hash, licence, source) and writes `asset.add`; prints the tool contract shape `{asset_id, path, type, cost_usd, parents, checks}`.
- `asset-status` picks or rejects an asset of the run; `--slot` refuses (exit 1) an asset that is not a take of that slot.
- `check-record` records a `measured`, `looked`, `reviewed` or `human` check on an asset; an unknown asset is exit 1.
- `check-rerun`: a check recorded again (same asset, kind and name in the run, or `--id <ck_…>`) keeps its id, so a pass clears an earlier fail. `delivery_blocked` names each blocking check id with its exact re-run command.
- `rejected-asset`: checks on a rejected asset do not block delivery, and a `reviewed` check on a rejected asset does not count as the review (`review_missing` until the take that ships is reviewed).
- `info-checks`: only checks on the run, on a picked asset (with or without a slot), on a take of a slot (`--slot`) or on a version block delivery or count as the review. Checks on any other asset (a source or a probe report that is not picked) show in `status` (`counts.checks`) and never block.
- `check-id`: `--id` must name a check of the run on the same asset as `--asset`, else exit 1 with nothing written.
- `empty-slot`: `--slot ""` is exit 1 and writes no file, record or event.
- `version-add` records the next version of a deliverable (numbered over the whole project) and copies the asset to `renders/<deliverable>/v<N>.<ext>`.
- `review-missing` refuses `gate open final` and `end` on a `standard` or `full` run with no `reviewed` check (exit 3), so skipping the final gate cannot skip the review; a `not_run` review lets the gate open and shows as a delivery blocker.

## How to get to it (user POV)

- `mycs asset add <file> --licence <id> --source <url|text> [--type <type>] [--slot <slot>]`.
- `mycs asset status <asset_id> pick|reject [--slot <slot>]`.
- `mycs check record --asset <id> --kind measured|looked|reviewed|human --name <name> --verdict pass|fail|not_run [--value <v>] [--note <text>] [--id <ck_id>]`.
- `mycs version add <deliverable> --asset <id>`.
- `mycs gate open final --title <question>` (see [gates.md](./gates.md)).

## Driving it with drive.mjs

Preconditions:

- A fresh `up` folder with `run start --title "Tool proof" --size standard` done.
- A small test file made with ffmpeg's `lavfi` sources, never downloaded or private media: `ffmpeg -v error -f lavfi -i testsrc2=duration=2:size=320x240:rate=25 -f lavfi -i sine=duration=2 -shortest <project>/sources/test.mp4`.

- **Add.** Run `asset add sources/test.mp4 --licence public-domain --source "test" --slot clip-1` (a take, so its checks block delivery). Stdout `{"asset_id":"as_…","path":"assets/source/as_….mp4","type":"video","cost_usd":0,"parents":[],"checks":[]}`; `cmp` of the source and the copy is equal; the record in `.my-creative-studio/assets.jsonl` has the `sha256:` hash and `"rights":{"source":"test","licence":"public-domain",…}`.
- **Review missing.** Run `gate open final --title Ship?`. Exit 3, `{"refused":true,"code":"review_missing","message":"… mycs check record --asset <id> --kind reviewed …"}`. Run `end`: exit 3, same code, message `… before the run can end …`.
- **Review not run.** Run `check record --asset <asset_id> --kind reviewed --name reviewer --verdict not_run`. Stdout has `"type":"check","verdict":"not_run"`. Run `gate open final --title Ship?` again: exit 0, `"waiting":true`.
- **Blocker.** Run `status`. It shows `Delivery blocked by: reviewer (not_run)`; `status --json` has it under `delivery_blockers`.
- **Fail, then pass.** Record `check record --asset <asset_id> --kind measured --name loudness --verdict fail`. `end` is exit 3 `delivery_blocked`, and the message names `loudness ck_… (fail)` and the command `mycs check record --id ck_… --asset <asset_id> --kind measured --name loudness --verdict pass|fail|not_run`. Run that command with `--verdict pass`: stdout has the same `"check":"ck_…"`; `status --json` has `"delivery_blockers":[]`; `end` is exit 0 after the review is recorded and the user passed the final gate (`gate open final --title Ship?`, `gate resolve final approve --by user`); before that answer it is exit 3 `final_missing`.
- **Source checks inform.** Add the file again without `--slot` (asset S) and record `check record --asset S --kind measured --name loudness --verdict fail`: `status --json` counts it under `counts.checks.fail` but not under `delivery_blockers`; a `reviewed` check on S does not clear `review_missing`. Run `asset status S pick`: now the loudness check is a blocker (`end` exit 3 `delivery_blocked`), and a review on S counts.
- **Re-cut needs its own review.** With two takes A and B (`--slot clip-1`): `check record --asset A --kind reviewed --name reviewer --verdict fail`, `asset status A reject`, `asset status B pick`, then `end`: exit 3 `review_missing`, and the message names `--asset B`. Record the review of B and pass the final gate as the user, then `end` is exit 0.
- **Empty slot.** Run `asset add sources/test.mp4 --licence public-domain --source test --slot ""`: exit 1, `must not be empty`; `assets/source/` still holds one file.
- **Pick.** Run `asset status <asset_id> pick`. Stdout has `"status":"picked"`.
- **Version.** Run `version add clip-1 --asset <asset_id>`. Stdout has `"version":1,"path":"renders/clip-1/v1.mp4"`; keep `ffprobe -v error -show_format -show_streams -of json <project>/renders/clip-1/v1.mp4` in `evidence/`.
- **Proof.** `node $D capture <dir>`; `events.jsonl` has `asset.add`, `check` (`"by":"agent"`), `gate.open`, `asset.status` and `version.add`, and no line for the refused gate open. Copy `assets.jsonl` into `evidence/` before `down`.

## Gotchas

- `check record` needs `--asset`: record a run-wide review on the asset the reviewer judged (the cut or the source).
- `version add` numbers over the whole project, not per run: `renders/<deliverable>/` is shared by every run.
- A quick run needs no review before the final gate or the end, but under Steer or Checkpoints it still needs the user's answer at the final gate (`final_missing`).
