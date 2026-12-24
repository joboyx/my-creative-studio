---
name: review-rounds
summary: Independent review of each version, the final gate, and a round for each set of notes the user gives
craft: [stages/w5-review, techniques/contact-sheet-review]
---

# Review rounds

W5 of a `standard` or `full` run. Read `mycs craft show W5` first; give the reviewer its "independent reviewer" part as the brief.

## Independent review

```sh
mycs stage W5
```

A standard or full run needs a reviewer that did not make the work and does not see your reasoning: a subagent, or the reviewer command the user set up. Give it, per deliverable: the version file path, a contact sheet of it (`mycs run frames.contact --source <version_id> --count 6` for a video), the brief, and the promise or plan row it must meet. Ask for a score from 1 to 10 and a pass or fail with one concrete fix per problem. The workflow lists what the reviewer checks for its medium. Record the result on each version:

```sh
mycs check record --asset <version_id> --kind reviewed --name reviewer --verdict pass --value <score> --note "<the reviewer's findings>"
mycs show --text "<score and main finding, one sentence per deliverable>" --title "What the reviewer found"
```

The last line is what the user sees from this step: a check alone is no result to look at.

- No subagent and no reviewer command: record `--verdict not_run --note "no reviewer available"`. The final gate then offers `accept-not-run`. Say so in the gate `--detail` and in chat: the files ship only when the user answers `accept-not-run`; `approve` alone leaves them blocked. On a free job the final gate asks nobody, so the user turns it on first (SKILL.md, step 12).
- A reviewer `fail`: fix it (a new take or version), then review the new version. At most 2 review rounds per version; then ask the user.

## The final gate

```sh
mycs gate open final --title "<deliver these N files to where?>" --detail "<one line per deliverable: name, version path, review score>"
mycs wait
```

## Notes: the next round

The user watches each version in the review room of the page and pins notes, while the final gate waits or, on a free job, whose final gate passes at once, when they want to: a tap on a video pins a note at that time, a drag pins it to a region of the frame. At a gate that waits, the `notes` answer closes the round. Then:

```sh
mycs note list --open --json
```

For each deliverable with notes, in this order:

1. Find the moment: `at_s` (and `end_s`) are seconds in the version; `region` is the part of the frame (`x,y,w,h` as fractions). Look at that time (a contact sheet, the transcript words).
2. Decide the fix with the workflow's steps, and keep the deliverable name. Write a change of plan to the feed (`mycs say`).
3. Make the next version (`renders/<deliverable>/v<N+1>`), and reject the one it replaces so its checks stop blocking delivery: `mycs asset status <old_version_id> reject`.
4. Check the new version and have the reviewer look at it again.
5. Answer each note with the version that addresses it:

```sh
mycs note reply <note> "<what you changed, with the measured value when there is one>" --addressed-in <N+1>
```

A note you cannot or should not follow (it asks for something outside the brief, or breaks a check): reply without `--addressed-in` and say why in one sentence. Every note gets an answer before you open the final gate again; the page shows each answer under its note and the check diff of the new version against the old one. After 3 rounds on one deliverable, propose a new brief or plan for it instead of a fourth version.

## Notes after the end

A note on a finished job opens it again. The `mycs wait` you left in the background (see the wrap step) prints `{"status":"notes","run":"<id>","notes":[…]}`: with `--run <id>` on every command, do the five steps above for these notes, deliver again what was delivered before, and end the job again:

```sh
mycs end
```

Everything else stays as it was: the plan, the other files, the spend. Only the ProRes files of a job with `"intermediates": "prores"` are gone (`mycs end` removes them): render again the one you need. On a job with a budget the final gate asks again for the new version.
