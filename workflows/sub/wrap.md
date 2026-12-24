---
name: wrap
summary: After the run ends, show the wrap report, write the lessons it proposes, ask the user which lessons apply to every job, and listen for notes on the finished files
craft: [stages/w7-wrap]
---

# Wrap

Answer every open note before you run `mycs end` (`mycs note list --open --json` lists none). Run this step after `mycs end` exit 0. Read `mycs craft show W7` first. The run has ended, so this step needs no `mycs stage`: the report is what the user sees from it.

```sh
mycs wrap --json
mycs learn add "<one rule another job can follow>" --from-check <check_id>
mycs learn list
```

- `mycs end` wrote `wrap/<run>.md` and `wrap/<run>.json`. Tell the user what the report says in three lines (what was finished and exported against the promise, spend against the budget, the slowest stage) and where the file is; the studio page shows it at W7.
- `report.lessons.proposed` lists each user note and each check that failed at some point. For each one that teaches a rule, write the rule in generic terms with `mycs learn add` and `--from-note <note_id>` or `--from-check <check_id>`. Name the note it belongs to when it is about one model or stage (`--note engines/<family>`, `--note stages/w4-post`); else it goes under `gotchas/<workflow>`. Skip findings that taught nothing.
- Ask the user which lessons should apply to every job. Relay each yes: `mycs learn promote <lesson> --by user` (the ids come from `mycs learn list`). A preference of the user's own taste goes to a taste note in the studio home: `mycs learn add "<rule>" --note taste/<topic> --layer home --by user`.
- Exit 3 `secret_in_lesson`: the text holds a key or token. Take it out and name the setting instead. Exit 3 `needs_user`: a home lesson or a promote needs the user's yes.

## Listen for notes

The finished files wait for the user in **Results** on the studio page. Tell them so, with the page URL, then leave one wait in the background (your tool's background option):

```sh
mycs wait --timeout 86400
```

- `"status":"notes"`: the user wants a change, and their note opened the job again (also a note you left open at the end). Make the next version, answer each note (`mycs note reply <note> "<what changed>" --addressed-in <version>`), run `mycs end` again and start the wait again. The steps are in the review-rounds sub-workflow, "Notes after the end".
- `"status":"ended"`: nobody wrote. Start it again while your session lasts.

Give `--run <id>` to every command of the job from here, with the `run` that the wait printed: without it, a command acts on the newest run of the project.
