# Spend

Before a paid call starts, the agent reserves its estimated cost; after the call, it settles the real cost or releases the reservation. The rules refuse a reservation before the user approves the concept and budget, while the run is paused or stopped, or over the budget or a cap. A settle that takes spend over the budget pauses the run, and only the user resumes it. Only the user changes the budget. At a $0 budget (a free job) every paid call is refused, and after the user raises it the user approves the concept and budget before the first one.

## Sub-features

- `reserve-before-gate` is refused with `concept_gate_not_passed`.
- `reserve` reserves money and prints a `call` id.
- `settle` records the real cost.
- `settle-over-budget` pauses the run with `over_budget`.
- `reserve-paused` is refused with `run_paused`.
- `release` frees a reservation without a charge.
- `free-refused`: on a run with a $0 budget, every paid call is refused with `over_budget`, whatever its gates say.
- `budget-raise`: raising the budget from $0 ends the automatic passes of `concept-and-budget` and `storyboard`; a pass by the user stays.
- `budget-set` changes the budget (`--by user`; `--by agent` is refused).

## How to get to it (user POV)

- `mycs spend reserve --provider <p> --usd <amount> [--model <m>]`.
- `mycs spend settle <call> --usd <amount>`, `mycs spend release <call>`.
- `mycs budget set <usd> --by user`.

## Driving it with drive.mjs

Preconditions:

- A fresh `up` folder with `run start --title "Spend proof" --size standard` done (budget $10).

- **Before the gate.** Run `spend reserve --provider example --model video-1 --usd 1`. Exit 3, code `concept_gate_not_passed`; the message names `mycs gate open concept-and-budget`.
- **Pass the gate.** Run `stage W1`, `gate open concept-and-budget --title "Approve $10"`, `gate resolve concept-and-budget approve --by user`.
- **Reserve.** Run `spend reserve --provider example --model video-1 --usd 1.5`. Stdout has `"type":"spend.reserve","call":"sp_…"`; keep the call id. `status --json` has `"reserved":1.5,"left":8.5`.
- **Settle.** Run `spend settle <call> --usd 1.25`. `status --json` has `"settled":1.25,"reserved":0`.
- **Release.** Reserve again, then run `spend release <call>`. `status --json` has `"reserved":0` and the settled amount is unchanged.
- **Budget.** Run `budget set 2 --by agent`: exit 3, `needs_user`. Run `budget set 2 --by user`: exit 0, `"budget_usd":2`.
- **Over budget.** Reserve `--usd 1.5`, then settle it `--usd 3`. Stdout has `"paused":{"code":"over_budget",…}`; `status --json` has `"paused":true,"over_by":…`. The next `spend reserve` exits 3 with `run_paused`; `resume` exits 3 with `needs_user`; `resume --by user` exits 0.
- **Free, then a budget.** Start `run start --title "Free first" --size standard --budget 0 --by user`, `stage W1`, `gate open concept-and-budget --title "Go on?"` (`"waiting":false`), `stage W2`. `spend reserve --provider example --usd 1` is exit 3 `over_budget`. Run `budget set 5 --by user`: the same reserve is exit 3 `concept_gate_not_passed`. `gate open concept-and-budget --title "Spend about $1?"` now prints `"waiting":true`; after `gate resolve concept-and-budget approve --by user` the reserve is exit 0.
- **Proof.** `node $D capture <dir>`; `events.jsonl` has the `spend.reserve`, `spend.settle`, `budget.set` and `run.pause` lines.

## Gotchas

- `spend settle` without a valid call id exits 1 and its hint lists the reserved calls. Take the id from the `spend reserve` stdout, not from a guess.
- `budget set` has no default `--by`; without it the command exits 1, not 3.
- Amounts are US dollars; `status --json` reports them as numbers, `status` as `$0.00` text.
