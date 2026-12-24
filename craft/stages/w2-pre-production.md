---
# Adapted from OpenMontage skills/meta/reviewer.md (scene plan review, slideshow risk) and
# skills/creative/storytelling.md (AGPL-3.0); modified: the W2 stage of mycs and its preflight.
id: stages/w2-pre-production
kind: stage
title: 'W2 Pre-production: what good looks like'
verified: 2026-12-03
sources:
  - OpenMontage skills/meta/reviewer.md
  - OpenMontage skills/creative/storytelling.md
  - OpenMontage skills/creative/broll-planning.md
---

# W2 Pre-production: what good looks like

The storyboard is the last cheap point to change anything. Ends with: the storyboard (plan) gate passed (at once on a free job).

## A good plan

- **Every row is a shot or clip** with: its time range, what the viewer sees (size, angle, motion), what they hear, its purpose, and its source (a source file and in/out points, a generated take with its model, a motion composition).
- **The deliverables it promises:** when the rows are shots of finished files (a reel and its cut-down loop), list those files in the storyboard's `deliverables` (`id`, `title`, `length_s`); the `id` is the `--deliverable` of their versions and deliveries. The page and the wrap report hold this list against what was delivered. When each row is a finished file of its own (a clip, a variant), leave `deliverables` out: each row is then a deliverable.
- **A timing source:** the transcript, the narration script with its word count, or the music's beat grid. Times come from it, not from guesses.
- **A look bible** for any generated or graded work: palette, light, lens, texture, the recurring subjects with their fixed visual facts. Keep it in the project's craft folder (`.my-creative-studio/craft/`).
- **An asset list:** every file the piece needs, with its source and licence, and what each paid one costs.

## Preflight (before the gate)

- Narration fits the length: words ÷ speech rate ≤ the slot (`principles/pacing`).
- Every asset has a source and a licence.
- Every provider the plan calls passes `mycs doctor` and has a key (`mycs models`).
- The total cost fits the approved budget.
- Variety: no three same-size shots in a row, text cards at most one in five (`principles/shot-variety`).
- Each row passes the standalone test when it will be watched alone (`principles/story-and-hooks`).

## Review it

- Read the plan as the viewer: does each row earn its place? Cut rows with no purpose.
- Check the riskiest row first (a generated face, a long chain, a tight sync) and plan a pilot of it.
- Put the plan on the page and ask: `mycs gate open storyboard --title "<question>"`.
