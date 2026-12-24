# Gates

At a gate the agent asks the user a question and waits for the answer. Only the user answers an `ask` gate and only the user changes who decides (the gate preset or one gate's mode); the CLI refuses the agent with code `needs_user`. The `concept-and-budget` gate guards money: no paid call before the user approves it. A run whose budget is $0 is a free job: under Checkpoints no gate asks, and paid calls are refused. While an `ask` gate is open and unanswered, the run cannot move past it (code `gate_open`), and delivery and the end need the user's pass at the `final` gate when it asks (code `final_missing`). The rule lives in `src/core/rules/gate-hold.ts` (`checkEventHold` from `writeEvent`, `checkToolHold` from the tool runtime) and `checkFinalGate` in `src/core/rules/delivery.ts`.

## Sub-features

- `gate-open` opens a gate with a title and options; an `auto` gate passes at once.
- `wait-waiting` returns `{"status":"waiting"}` while the gate is open.
- `wait-resolved` returns the answer once the gate is resolved.
- `gate-resolve-user` records the user's answer (`--by user`).
- `gate-resolve-agent` is refused at an `ask` gate (`needs_user`).
- `gates-set` changes the preset or one gate's mode (`--by user`; `--by agent` is refused).
- `review-missing`: on a `standard` or `full` run, `gate open final` is refused (exit 3) until a `reviewed` check exists; recipe in [assets-and-checks.md](./assets-and-checks.md).
- `gate-open-hold`: while an `ask` gate waits, exit 3 `gate_open` for `stage` to a later stage, a `mycs run <tool>` that makes a take, a version or a delivery (every tool but `speech.transcribe`, `frames.contact` and `video.probe`, and those too with `--slot`), `deliver.platform`, `version add`, `gate open` of another gate, and `end` (also `--by user`). The message names the gate, its question and the unblock step. Nothing is written.
- `gate-open-allowed`: while it waits, reads (`status`, `wait`, `tools`), `say`, `doc put`, `check record`, `asset add` of a source (no `--slot`), `gate open` of the same gate, and the tools that only inform still work.
- `gate-auto-no-hold`: a gate the user set to `auto` (or a preset that makes it `auto`) holds nothing.
- `free-no-stop`: at a $0 budget, Checkpoints passes every gate at once (`"waiting":false`), and delivery and `end` need no final pass; the checks and the review still block.
- `free-still-asks`: on a free run, Steer asks at every gate, and a gate the user set to `ask` asks. Under Checkpoints, a gate that already waits when the budget becomes $0, or whose latest user answer is `notes` or `reject`, keeps asking until the user passes it.
- `final-missing`: when the `final` gate asks (Steer, Checkpoints with a budget), `deliver.platform` and `end` are exit 3 `final_missing` until the user passes it (`approve`, another option, or `accept-not-run`); after `notes` or `reject` the message names that answer.
- `ended-no-wait`: an old log with an open gate and then `run.end` shows no waiting gate (`status` "Nothing waiting.", `wait --timeout 1` `ended`, the page no Approve).
- `wait-notes`: on an ended run `wait` returns `{"status":"notes","notes":[…]}` 15 s after the user's last note, or `{"status":"ended"}` at the timeout. On a running run with no gate it returns at once, with `open_notes` when a note has no answer; `stage` prints `open_notes` too.

## How to get to it (user POV)

- `mycs gate open <gate> --title <question> [--detail <text>] [--options a,b]`; the gates are `brief`, `concept-and-budget`, `storyboard`, `pilot-take`, `version`, `final`.
- `mycs wait [--timeout <seconds>]`.
- `mycs gate resolve <gate> <answer> --by user [--note <text>]`; the answers are the options, `notes` and `reject`.
- `mycs gates set --preset steer|checkpoints|autopilot --by user`, or `--gate <gate> --mode ask|auto --by user`.
- The studio page will add a second way for the user to answer (see [studio-page.md](./studio-page.md)).

## Driving it with drive.mjs

Preconditions:

- A fresh `up` folder with `run start --title "Gate proof" --size standard` and `stage W1` done.

- **Open.** Run `gate open concept-and-budget --title "Pick a concept and approve the $10 budget" --options night-drive,city-lights`. Stdout has `"type":"gate.open","waiting":true,"mode":"ask"`.
- **Waiting.** Run `wait --timeout 1`. Stdout `{"status":"waiting","gate":"concept-and-budget",…,"options":["night-drive","city-lights","notes","reject"]}`, exit 0.
- **Agent answer refused.** Run `gate resolve concept-and-budget night-drive --by agent`. Exit 3, `{"refused":true,"code":"needs_user",…}`; `status --json` still lists the gate under `waiting`.
- **User answer.** Run `gate resolve concept-and-budget night-drive --by user`. Stdout has `"type":"gate.resolve","answer":"night-drive"`.
- **Resolved.** Run `wait --timeout 1`. Stdout `{"status":"resolved","gate":"concept-and-budget","answer":"night-drive","note":null}`.
- **Preset.** Run `gates set --preset steer --by agent`: exit 3, `needs_user`. Run `gates set --preset steer --by user`: exit 0.
- **Proof.** `node $D capture <dir>`; `events.jsonl` has the `gate.open` line with `"by":"agent"` and the `gate.resolve` line with `"by":"user"`, and no line for the refused calls.

Gate hold (a second `up` folder, the `media tools` capability, a source video from ffmpeg in `project/sources/talk.mp4`):

- **Wait at the plan.** `run start --title "Hold proof" --size standard --workflow clips`, `stage W0`, `asset add sources/talk.mp4 --licence own --source "made by me"` (the `asset_id` is `<source_id>`), `stage W2`, `gate open storyboard --title "Cut these 1 clips?"`: `"waiting":true` (with the $10 budget of `up`, Checkpoints asks at the storyboard before a promise is locked).
- **Held.** Each of `stage W3`, `run video.cut --source <source_id> --in 1 --out 9 --slot clip-1`, `version add clip-1 --asset <source_id>`, `run deliver.platform --source <source_id> --platform reels --deliverable clip-1`, `gate open final --title Ship?` and `end`: exit 3 `{"refused":true,"code":"gate_open","message":"The storyboard gate waits for the user (\"Cut these 1 clips?\"), so the run cannot … yet. To unblock: ask the user, then relay their answer: mycs gate resolve storyboard <answer> --by user (answers: approve, notes, reject); or, when the user answers on the page, wait for it: mycs wait. …"}`. (`gate open final` on a standard run with no review gives `review_missing` first.)
- **Allowed.** `say "Plan is ready"`, `run frames.contact --source <source_id> --count 2`, `status --json` (`"waiting":[{"gate":"storyboard",…}]`, stage still `W2`): exit 0.
- **User answers.** `gate resolve storyboard approve --by user`; then `stage W3` and the cut are exit 0.
- **Final.** After a review (`check record --asset <clip_id> --kind reviewed --name reviewer --verdict pass`), `run deliver.platform …` and `end` are exit 3 `final_missing` until `gate open final --title "Deliver clip-1?"` and `gate resolve final approve --by user`; then both are exit 0 and `status` shows `Nothing waiting.` and `ended`.

Free job (a third `up` folder, the `media tools` capability, a source video from ffmpeg in `project/sources/talk.mp4`):

- **Start.** `run start --title "Free proof" --size standard --workflow clips --budget 0 --by user`, then `asset add sources/talk.mp4 --licence own --source "made by me"` (`<source_id>`).
- **No gate waits.** `stage W0`, `gate open brief --title "Right brief?"`, `stage W2`, `gate open storyboard --title "Cut this clip?"`: each `gate open` prints `"type":"gate.resolve","waiting":false,"mode":"auto"`.
- **Checks still hold.** `stage W3`, `run video.cut --source <source_id> --in 1 --out 5 --slot clip-1` (`<clip_id>`), `version add clip-1 --asset <clip_id>`, then `end`: exit 3 `review_missing`.
- **Deliver and end.** `check record --asset <clip_id> --kind reviewed --name reviewer --verdict pass`, `gate open final --title "Ship clip-1?"` (`"waiting":false`), `run deliver.platform --source <clip_id> --platform reels --deliverable clip-1` and `end`: exit 0, with no `--by user` after the start. `status --json` has `"ended":true,"waiting":[]`.
- **Upload still asks.** with `"upload":{"platforms":["youtube"]}` in `home/settings.json`, `upload <delivered_id> --to youtube --title "Clip" --by agent` is exit 3 `needs_user`.
- **Steer and one gate.** In a new run with `--budget 0 --gates steer --by user`, `gate open brief --title "Right brief?"` prints `"waiting":true`. In a new free run, after `gates set --gate final --mode ask --by user`, `end` on a reviewed run is exit 3 `final_missing`.
- **A gate that waits when the run becomes free.** In a new run with `--size quick --budget 5 --by user`: `gate open final --title "Ship it?"` (`"waiting":true`), `budget set 0 --by user`, then `end` is exit 3 `gate_open` and `gate resolve final approve --by agent` is exit 3 `needs_user`. After `gate resolve final approve --by user`, `end` is exit 0.
- **Proof.** `node $D capture <dir>`: `events.jsonl` has no `gate.open` line for the free run, and each `gate.resolve` line is `"by":"studio"` with `"answer":"auto"`.

## Gotchas

- `gate resolve` and `gates set` have no default `--by`: without it they exit 1 (`required option '--by <who>'`), which is not the `needs_user` refusal. Pass `--by agent` to prove the refusal.
- `wait` blocks up to 50 s by default. Use `--timeout 1` in a proof; call it again on `waiting` or `paused`.
- A refused command writes no event. Prove the refusal by its exit code and stdout, and the absence in `events.jsonl`.
- A held tool run is refused before the tool starts, and again when it returns if a gate opened while it ran; either way nothing it made is written (no file in `assets/`, `renders/` or `deliver/`, no record, no event). Only the tool ids in `INFORMING_TOOLS` run while a gate waits; a new tool on an informing capability is held until its id is listed.
- `end` checks in this order: `gate_open`, `review_missing`, `delivery_blocked`, `final_missing`. `deliver.platform` checks `gate_open` first, then `delivery_blocked`, then `final_missing`.
