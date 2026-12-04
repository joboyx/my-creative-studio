# Craft notes

Short notes on how to make good work, for the agent that runs a job. `mycs craft list` lists them; `mycs craft show <note>` prints one, merged with the user's and the project's own notes.

| Folder        | Kind         | Holds                                                                    |
| ------------- | ------------ | ------------------------------------------------------------------------ |
| `engines/`    | N1 engine    | one provider model family: prompt structure, limits, failures, cost tips |
| `techniques/` | N2 technique | one method: two-pass loudness, captions, reframing, chaining             |
| `principles/` | N3 principle | editing grammar, pacing, colour, type, sound, the "AI look" mistakes     |
| `stages/`     | N4 stage     | what good looks like at W0 to W7, and how to review it                   |
| `taste/`      | N5 taste     | the user's standing preferences (studio home only, never shipped)        |
| `gotchas/`    | N6 gotcha    | lessons from failed checks, reviews and notes (studio home or project)   |

## Note format

A Markdown file with a header:

```markdown
---
# Adapted from OpenMontage <path> (AGPL-3.0); modified: <how>.   (only for an adapted note)
id: engines/seedance # its path under craft/ without .md
kind: engine # engine, technique, principle or stage
title: Seedance video (ByteDance)
verified: 2026-12-03 # the day it was last checked against its sources
models: [replicate-seedance-1-lite] # engine notes only: ids of data/models.json
sources: # web addresses, "OpenMontage <path>" or "mycs <path>"
  - https://replicate.com/bytedance/seedance-1-lite
---
```

Write imperative, short and specific: what to do, the numbers, what fails. No filler, no private names; use made-up examples. A model in `data/models.json` names its note in `craft`, and a tool in `data/tools/` lists the notes to read before it in `craft`. `test/craft.test.ts` checks every header, source and link.

## Three layers

`mycs craft show` reads, in order:

1. **Shipped:** this folder. It changes only by pull request. `npm run build` reads and checks it and compiles the notes into the CLI, so an edit shows after the next build (the skill launcher rebuilds when a file here is newer than the bundle).
2. **Studio home:** `$MY_CREATIVE_STUDIO_HOME/craft/` (default `~/.config/my-creative-studio/craft/`).
3. **Project:** `<project>/.my-creative-studio/craft/`.

A file at the same path (`engines/seedance.md`) in a later layer joins that note. By default its text is **appended** under a heading ("From your studio home", "From this project"). With `merge: replace` in its header it **replaces** the text, title, verified date and sources before it. A file at a new path adds a note; outside a kind folder its header needs a `kind`. Headers are optional in the studio home and the project.

## Lessons

`mycs learn add "<rule>"` writes a lesson as one list item of a note in the project layer (`--layer home --by user` for the studio home): `- <rule> _(ls_<id> · <source> · <day> · runs: <project>/<run>)_`. The id comes from the note and the rule, so the same rule from a later run adds that run to the item instead of a second item. A note keeps at most 20 lessons per layer. `mycs learn promote <lesson> --by user` moves a project lesson to the studio home. A home lesson learned in two runs or more, with no private term, is a candidate for this folder: it gets here only through a pull request, in the author's own words.

## Staleness

`mycs doctor` flags an engine note when it was verified more than 90 days ago, when a model it lists is not in the model list, or when a model entry's `checked` date is later than the note's `verified` date (the entry changed). It also names models with no engine note. To clear it, check the note against its sources and the model entry, then update `verified`.
