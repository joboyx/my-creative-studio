# Projects and runs

A user makes a project folder, starts a run in it, moves the run through the stages (W0 brief to W7 wrap), writes to the run feed and the composed blocks, locks the promise of the job, and pauses, resumes, stops or ends the run.

## Sub-features

- `init` makes the project folders (`.my-creative-studio/`, `assets/`, `deliver/`, `renders/`, `sources/`, `work/`); safe to run again.
- `run-start` starts a run (`r1`, `r2`, …) with the preset and budget from the home settings.
- `run-start-user` starts a run with a preset or budget that the user names (`--by user`).
- `run-start-free`: with no `--budget` and no `budget_usd` in the home settings, the run starts at $0, a free job.
- `stage` enters a stage. The agent leaves a stage for a later one only when the user can see something from it (`nothing_shown`), or with `--nothing-to-show <why>`.
- `say` writes a line to the run feed.
- `work-start` and `work-end` record work done by hand; every `mycs run <tool>` writes the same two records by itself.
- `show` puts an early result on the page: a file of the run or a text.
- `doc-put` writes or replaces a composed block from a file.
- `promise-lock` locks provider, model, length, format and motion.
- `pause`, `resume`, `stop`, `end` control the run.
- `reopen`: the user's note on an ended run writes `note.add` and `run.reopen` together and the run goes on with everything as it was; `end` ends it again and writes the wrap report again. On a stopped run the note is only saved. An open note from before the end opens the run at the next `mycs wait`.

## How to get to it (user POV)

- `mycs init [dir]`, `mycs run start --title <t> --size quick|standard|full [--budget <usd> --gates <preset> --by user]`.
- `mycs stage <W0…W7> [--nothing-to-show <why>]`, `mycs say <text> [--why <reason>]`, `mycs doc put <block> <id> --file <path>`.
- `mycs work start <words> [--part <id>]`, `mycs work end <work> [--failed|--dropped] [--why <reason>]`, `mycs show <asset_id>|--text <words> [--part <id>] [--title <words>]`.
- `mycs promise lock --provider … --model … --length … --format … --motion …`.
- `mycs pause|resume|stop|end [--by user] [--reason <text>]`.
- Every command takes `--project <dir>` and `--run <id>`; `drive.mjs run` starts in the project folder, so the default project is right.

## Driving it with drive.mjs

Preconditions:

- A fresh `up` folder (already `init`ed).

- **Init again.** Run `init`. Exit 0, stdout `{"project":"<dir>/project"}`.
- **Start.** Run `run start --title "Launch cut" --size standard`. Stdout `{"run":"r1"}`; `status --json` shows `"budget":10` and the feed line `Run started: Launch cut (standard, budget $10.00, gates checkpoints)`.
- **Start with a user budget.** Run `run start --title "Second cut" --size standard --budget 20 --by user`. Stdout `{"run":"r2"}`. The same command without `--by user` exits 3 with code `needs_user`.
- **Start with no budget anywhere.** In a second `up` folder, take `budget_usd` out of `home/settings.json`, then run `run start --title "Free cut" --size standard`. Stdout `{"run":"r1"}`; `status --json` shows `"budget":0`, and the `run.start` line is by `studio`.
- **Stage.** Run `stage W1`. Stdout has `"type":"stage.enter","stage":"W1"`; `status --json` has `"stage":"W1"`. Then `stage W2`: exit 3 `nothing_shown`, and the message names `mycs show` and `--nothing-to-show`. `show --text "Two ideas"`, then `stage W2` again: exit 0. `stage W3 --nothing-to-show "Only names changed"`: exit 0, the event has `nothing_to_show`, and What happened on Now has the reason.
- **Feed.** Run `say "Two concepts are ready" --why "The brief is approved"`. Stdout has `"type":"say"`.
- **Work by hand.** Run `work start "Writing the hooks" --part clip-01`. Stdout has `"type":"work.start"` and `"work":"wk_…"`; the event has no `owner`. `work end <work>` prints `"outcome":"done"`; the same again exits 1 `work "wk_…" is not open in run r1` with a hint; so does the id of a running tool, which ends its own work, and the hint never lists it. After `stop --by user`, `work start` exits 3 `run_stopped` (`run_closed` on an ended run), and `work end` of open work still exits 0.
- **Early result.** Run `show --text "Hook: bread needs time" --part clip-01`. Stdout has `"type":"output.show"`. `show as_unknown` and `show` with nothing exit 1 with a hint.
- **Block.** Write `project/work/brief.json` with `{"goal":"A 30 s launch cut"}`, then run `doc put brief brief --file work/brief.json`. Stdout has `"type":"doc.put","block":"brief","block_id":"brief"`.
- **Promise.** Run `promise lock --provider example --model video-1 --length 30 --format 9:16 --motion "live action"`. Stdout has `"type":"promise.lock"`.
- **User pause.** Run `pause --by user --reason "Waiting for the logo files"`. A later `stage`, `gate open`, `work start`, `version add`, a tool that makes something and `end` each exit 3 with `run_paused`, also at $0; `say`, `doc put`, `show` and `note reply` exit 0; `wait --timeout 1` prints `paused`. Then run `resume`. The resume exits 3 with code `needs_user`; `resume --by user` exits 0 and `status --json` has `"paused":false`.
- **End.** Run `end`. Refused in this order: exit 3 `run_paused` while the user's pause holds the run (not with `--by user`); `gate_open` while a gate waits for the user (also with `--by user`; see [gates.md](./gates.md)); `review_missing` on a `standard` or `full` run with no `reviewed` check (see [assets-and-checks.md](./assets-and-checks.md)); `delivery_blocked` while a check failed or did not run and the user has not accepted it at the `final` gate; `final_missing` while the final gate asks (Steer, Checkpoints with a budget) and the user has not passed it. Exit 0 with `"type":"run.end"` after `gate open final --title Ship?` and `gate resolve final approve --by user`.
- **Reopen.** On an ended run start `wait --timeout 120` in the background, then `note add "Hold the last shot longer" --asset <version_id> --at 2 --by user`. The log ends with `note.add` and `run.reopen` (`by` `user`), `status --json` has `"ended":false`, and after 15 s the wait prints `"status":"notes"` with the note. Then `version add <deliverable> --asset <new_id>`, `note reply <note> "Held 1 s longer" --addressed-in 2`, `end`: exit 0 and a new wrap report. The same note as `--by agent` is exit 3 `needs_user`.
- **End with an open note.** `note add "Start later" --asset <version_id> --by user`, then `end`: exit 0 with `open_notes`. `wait --timeout 30` prints `"status":"notes"` with it, the last log line is `run.reopen` (`by` `user`), and `stage W5` works. Once every note has its answer, `end` prints no `open_notes` and `wait --timeout 1` prints `{"status":"ended"}`.
- **Reopen after a raise from $0.** On a free `standard` run open `concept-and-budget` and `storyboard` (each passes at once), record a `reviewed` check, `end`, `budget set 5 --by user`, pass the final gate, `end` again, then add a user note: `spend reserve --provider fal --model video-1 --usd 1` is exit 3 `concept_gate_not_passed`.
- **Reopen with ProRes files.** With `{"intermediates":"prores"}` in the project settings, cut a clip, add it as a version, end, and add a user note. Make and add the next version: `gate open final` works. `run deliver.platform` and `run video.probe` of the first clip are exit 3 `asset_changed` with `render it again`; the new clip ships.
- **Proof.** `node $D capture <dir>`; `evidence/events.jsonl` has one line per command above, each with `"run"` and `"by"`.

## Gotchas

- A run with no budget is free, so under Checkpoints its gates do not ask. `up` sets `budget_usd` to 10; a proof of a gate that asks needs that budget (or `--budget <usd> --by user`).
- A command without `--run` acts on the latest run. After a second `run start`, pass `--run r1` to act on the first.
- `doc put --file` reads the path relative to the project folder (the working folder of `drive.mjs run`).
