# Status and the event log

`mycs status` shows what is waiting, the spend, what stops the run and the last feed lines. Every write is one line in the project's event log, `.my-creative-studio/events.jsonl`; the status is computed from it. The log is the second view that proves a write.

## Sub-features

- `status-text` prints the summary for a person.
- `status-json` prints the summary as one JSON object.
- `events-log` holds one JSON event per line.
- `status-no-project` fails with a hint outside a studio project.

## How to get to it (user POV)

- `mycs status` or `mycs status --json`, in the project folder or with `--project <dir>`, and `--run <id>` for an older run.
- Read `<project>/.my-creative-studio/events.jsonl` (append-only; do not edit it).

## Driving it with drive.mjs

Preconditions:

- A fresh `up` folder with `run start --title "Status proof" --size standard` done.

- **JSON summary.** Run `status --json`. One object with `run`, `title`, `size`, `stage`, `paused`, `stopped`, `ended`, `waiting`, `spend {settled, reserved, budget, left, over_by}`, `stop`, `delivery_blockers`, `counts`, `last`.
- **Text summary.** Run `status`. The first line is `Nothing waiting.` or the open gate; then `Run r1 · Status proof · standard · …` and a `Spend:` line.
- **Not a project.** Run `--project <dir>/home status`. Exit 1, `{"error":"… is not a studio project …","hint":"run mycs init … first"}` on stderr.
- **Event log.** Run `node $D capture <dir>` and read `evidence/events.jsonl`. Each line is `{"v":1,"id":"ev_…","at":"<ISO time>","run":"r1","by":"studio|agent|user","type":"<type>","data":{…}}`. `run.start` is by `studio`; a command the agent ran is by `agent`; a `--by user` command is by `user`.
- **Proof.** `jq -c '{type,by,data}' evidence/events.jsonl` lists the writes in order; compare the last one with the command you just ran.

## Gotchas

- The command reply (`{"run","type","id",…}`) is a short echo; the full event, with `by` and `data`, is only in the log.
- A refused command (exit 3) writes no line. Count the lines before and after to prove it.
- `spend.settle` over budget also writes a `run.pause` line by `studio`.
