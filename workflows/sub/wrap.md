---
name: wrap
summary: After the run ends, show the wrap report, write the lessons it proposes, and ask the user which lessons apply to every job
craft: [stages/w7-wrap]
---

# Wrap

Run after `mycs end` exit 0. Read `mycs craft show W7` first. The run has ended, so this step needs no `mycs stage`: the report is what the user sees from it.

```sh
mycs wrap --json
mycs learn add "<one rule another job can follow>" --from-check <check_id>
mycs learn list
```

- `mycs end` wrote `wrap/<run>.md` and `wrap/<run>.json`. Tell the user what the report says in three lines (delivered against promised, spend against the budget, the slowest stage) and where the file is; the studio page shows it at W7.
- `report.lessons.proposed` lists each user note and each check that failed at some point. For each one that teaches a rule, write the rule in generic terms with `mycs learn add` and `--from-note <note_id>` or `--from-check <check_id>`. Name the note it belongs to when it is about one model or stage (`--note engines/<family>`, `--note stages/w4-post`); else it goes under `gotchas/<workflow>`. Skip findings that taught nothing.
- Ask the user which lessons should apply to every job. Relay each yes: `mycs learn promote <lesson> --by user` (the ids come from `mycs learn list`). A preference of the user's own taste goes to a taste note in the studio home: `mycs learn add "<rule>" --note taste/<topic> --layer home --by user`.
- Exit 3 `secret_in_lesson`: the text holds a key or token. Take it out and name the setting instead. Exit 3 `needs_user`: a home lesson or a promote needs the user's yes.
