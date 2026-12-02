# Multi-surface journeys

A user job crosses several features: setup, a run, a gate the user answers, a paid call inside the budget, and the status the user reads. A full sweep drives the feature files in index order and ends with this journey.

## Sub-features

- `journey-chat` is the job as it runs today: the user answers in chat and the agent relays with `--by user`.
- `journey-page`: the clips job with the gates answered on the studio page by `evals/clips-long-talk/answer-gates.mjs`, checked by `evals/run.sh clips-long-talk --project <dir>/project` (see [skill-and-workflows.md](./skill-and-workflows.md), Eval check).

## How to get to it (user POV)

- The README quick start: `mycs setup`, `mycs init`, `mycs run start`, `mycs stage W1`, `mycs gate open`, `mycs wait`, `mycs gate resolve … --by user`, `mycs spend reserve`, `mycs spend settle`, `mycs status`.

## Driving it with drive.mjs

Preconditions:

- A fresh `up` folder (`setup --yes` and `init` done).

- **Start.** Run `run start --title "Launch cut" --size standard`. Stdout `{"run":"r1"}`.
- **Ask.** Run `stage W1`, then `gate open concept-and-budget --title "Pick a concept and approve the $10 budget" --options night-drive,city-lights`, then `wait --timeout 1`: `{"status":"waiting",…}`.
- **Money is guarded.** Run `spend reserve --provider example --model video-1 --usd 3.60`. Exit 3, `concept_gate_not_passed`.
- **User answers.** Run `gate resolve concept-and-budget night-drive --by user`, then `wait --timeout 1`: `{"status":"resolved","answer":"night-drive",…}`.
- **Paid call.** Run `spend reserve --provider example --model video-1 --usd 3.60`; take the `call` id; run `spend settle <call> --usd 3.40`.
- **Read.** Run `status --json`: `"waiting":[]`, `"spend":{"settled":3.4,"reserved":0,"budget":10,"left":6.6,"over_by":0}`.
- **Proof.** `node $D capture <dir>`. `events.jsonl` holds, in order: `run.start` (studio), `stage.enter` (agent), `gate.open` (agent), `gate.resolve` (user), `spend.reserve`, `spend.settle`; the refused reserve left no line.

## Gotchas

- `journey-page` needs uv and a 262 MB download (once, into `evals/.cache/`), and takes about 15 min; the transcript alone takes about 3 min.
