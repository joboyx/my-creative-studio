# Workflows

A workflow is a ready plan for one kind of job: a Markdown file with a header and its steps per stage. It is a guide, not a forced track; the CLI rules apply either way. Shared parts are **sub-workflows** in `sub/`, so one fix reaches every workflow that names it.

`mycs workflow list` lists them, `mycs workflow find --inputs <kinds> --outputs <outputs>` ranks them against a brief, `mycs workflow show <name>` prints one with its sub-workflows and the capabilities this machine lacks, and `mycs workflow new <name>` saves the user's own.

## Header

```markdown
---
# Adapted from OpenMontage <path> (AGPL-3.0); modified.   (only for an adapted file)
name: clips # the file name without .md
summary: Cut a long talk into short vertical clips with captions
inputs: [video] # what the user brings: video, audio, image, text, 3d
outputs: ['video:9x16'] # what it makes: video, audio, image or 3d, with an aspect when it matters
size: standard # the usual size: quick, standard or full
layout: batch # the page layout of W3 to W5: batch, storyboard, clock, edit-room, rounds
part: [clip, clips] # what one part of the job is called, and several, in plain words
steps: # each stage it uses: <stage>: <the step in plain words> -> <what the user sees from it>
  - W0: Agree on the brief -> the brief, with your platforms and the length
  - W2: Choose the moments -> the scored moments, then the clip plan
gates: [brief, storyboard, final] # the gates it opens
sub-workflows: [transcribe, captions] # files in sub/
capabilities: [speech.transcribe, video.edit] # registry capabilities (data/tools/*.json) it uses
needs: [video.stabilize] # capabilities with no tool yet
craft: [principles/story-and-hooks] # craft note ids its steps link
checks: social-9x16 # the check profile of its deliverables, when one fits
proven: 0 real runs # raised only when a real run with it passed
---
```

`part` and `steps` are the words the studio page shows: `mycs run start --workflow <name>` and `mycs stage <stage>` write them into the log of the run. A shipped workflow has both, with a step for every stage its text names; a workflow of the user works without them. `mycs workflow new --file <file>` takes both from the header of the file only, not from the `--from` workflow.

The steps of a shipped workflow also say what the parts are in the plan, with one example of the plan as JSON (the test puts it on the page with `mycs doc put`), and what to show at each step.

A sub-workflow header has `name`, `summary`, and optionally `capabilities`, `needs` and `craft`. `test/workflows.test.ts` checks every header, capability, craft link and sub-workflow name.

## Gates and money

`gates` lists the gates a workflow opens, not the ones that ask: that is the user's preset and the budget. At a $0 budget, the default, the job is free and no gate asks, so a workflow never tells the agent to ask for a budget or an approval for free work. Each step still opens its gate (a gate that is `auto` passes at once), and a workflow with paid parts asks for the budget through the sub-workflow `paid-takes`.

## Layers

The workflow commands read, in order: this folder, the studio home's `workflows/` (where `mycs workflow new` writes), and the project's `.my-creative-studio/workflows/`; each may hold a `sub/` folder. A file with the same name in a later layer replaces the one before it, whole.
