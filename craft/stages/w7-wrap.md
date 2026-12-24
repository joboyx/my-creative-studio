---
id: stages/w7-wrap
kind: stage
title: 'W7 Wrap: what good looks like'
verified: 2026-12-03
sources:
  - mycs craft/README.md
  - mycs skills/my-creative-studio/SKILL.md
---

# W7 Wrap: what good looks like

Close the job so the next one starts better. Ends with: the lessons and reusable parts saved.

## Good wrap

- **The wrap report:** `mycs end` writes it to `wrap/<run>.md` (`mycs wrap` prints it again). Read it with the user: promised against made and delivered, real cost against the budget per provider, with the reason for each overrun (retakes, a model swap, a longer cut), and the slowest stage.
- **Lessons:** what failed and how it was fixed, written as a rule another job can use ("Wan 3.0 adds a sound track; strip it"), not as a story of this job. Generic terms only: "a talking-head interview", not names. The report proposes one per user note and per check that failed; `mycs learn add "<rule>" --from-check <check_id>` writes one.
- **Where a lesson goes:** a lesson about this project only stays in the project layer (the default of `mycs learn add`); a lesson about one user's taste or account goes to their studio home, only with their yes (`--layer home --by user`, or `mycs learn promote <lesson> --by user`); a lesson about a model or a technique that held in two runs or more is a candidate for the shipped notes (a pull request, after a private-term check; the studio never writes them).
- **Reusable parts:** the look bible, characters with their reference frames, voices, music beds and brand kits stay as assets with their rights; a new run brings one in with `mycs library reuse <asset_id> --from <project dir>`.

## Review it

- Would the next agent on a similar job avoid this job's top two mistakes after reading the lessons? If not, rewrite them.
- No secrets, keys, private names or client material in any lesson.
- A lesson that contradicts a shipped note: say which note and why, so the note gets checked.
