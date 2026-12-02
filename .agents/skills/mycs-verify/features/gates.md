# Gates

At a gate the agent asks the user a question and waits for the answer. Only the user answers an `ask` gate and only the user changes who decides (the gate preset or one gate's mode); the CLI refuses the agent with code `needs_user`. The `concept-and-budget` gate guards money: no paid call before the user approves it.

## Sub-features

- `gate-open` opens a gate with a title and options; an `auto` gate passes at once.
- `wait-waiting` returns `{"status":"waiting"}` while the gate is open.
- `wait-resolved` returns the answer once the gate is resolved.
- `gate-resolve-user` records the user's answer (`--by user`).
- `gate-resolve-agent` is refused at an `ask` gate (`needs_user`).
- `gates-set` changes the preset or one gate's mode (`--by user`; `--by agent` is refused).
- `review-missing`: on a `standard` or `full` run, `gate open final` is refused (exit 3) until a `reviewed` check exists; recipe in [assets-and-checks.md](./assets-and-checks.md).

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

## Gotchas

- `gate resolve` and `gates set` have no default `--by`: without it they exit 1 (`required option '--by <who>'`), which is not the `needs_user` refusal. Pass `--by agent` to prove the refusal.
- `wait` blocks up to 50 s by default. Use `--timeout 1` in a proof; call it again on `waiting` or `paused`.
- A refused command writes no event. Prove the refusal by its exit code and stdout, and the absence in `events.jsonl`.
