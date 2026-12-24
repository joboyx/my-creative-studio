---
# The readability, crop floor, dead-time and callout rules are adapted from OpenMontage
# skills/pipelines/screen-demo/executive-producer.md (AGPL-3.0); modified.
name: screen-demo
summary: Turn a screen recording into a clear product demo or tutorial, with zooms, callouts and a narrated or captioned walk-through
inputs: [video]
outputs: ['video:16x9']
size: standard
layout: edit-room
part: [step, steps]
steps:
  - W0: Agree on the brief -> the brief in short
  - W2: List the steps to show -> the steps of the demo, with what is cut
  - W3: Zoom, label and narrate -> the narration when there is one, then each step with its zoom
  - W4: Add the captions -> the whole demo with captions
  - W5: Review the demo -> what the reviewer found
  - W6: Deliver the demo -> the finished file
  - W7: Look back -> the report of the job and what it taught
gates: [brief, storyboard, version, final]
sub-workflows: [transcribe, voiceover, motion, captions, review-rounds, wrap]
capabilities:
  - speech.transcribe
  - speech.generate
  - frames.contact
  - video.measure
  - motion.preview
  - motion.render
  - captions.plan
  - video.captions
  - audio.clean
  - video.zoom
  - video.assemble
  - deliver.file
craft:
  - principles/typography
  - principles/pacing
  - techniques/contact-sheet-review
  - techniques/voice-cleanup
  - techniques/screen-zoom
  - techniques/assemble-edit-list
proven: 0 real runs
---

# Screen demo

A screen recording becomes a demo a viewer can follow: each step shown, the click visible, the text on screen readable, the waiting cut out. The user records; the studio edits, zooms, labels and narrates.

Read [SKILL.md](../skills/my-creative-studio/SKILL.md) first. `mycs workflow show screen-demo` prints this with its sub-workflows and names the capabilities this machine lacks.

## Brief (W0)

```sh
mycs run start --title "<title>" --size standard --workflow screen-demo
mycs stage W0
```

Ask:

1. The recording(s), at full resolution, and whether they show private data (names, e-mail addresses, keys, customer records) that must be blurred or cut.
2. The task the viewer learns, and who they are (first-time user or expert).
3. Narration: the user's own voice in the recording, a generated voice from a script, or captions only.
4. Length target and where it is shown (16:9 for help pages and video sites; a vertical teaser via the `variants` workflow).

Write the answers down as the brief, so the user sees what you understood:

```sh
mycs doc put brief brief --file work/brief.json --title Brief
```

## Pre-production (W2): the step list

`mycs stage W2`.

1. Watch the recording through contact sheets (`mycs run frames.contact --source <source_id> --count 16`) and, when it has speech, the sub-workflow **transcribe**.
2. Write the step list as a storyboard: one row per step, with the in and out of the useful part, the region to zoom on (the part of the screen where the action is), the callout text (at most 5 words), and the narration line.
3. Mark the dead time: loading screens, typing of long text, mouse searching. Cut it or speed it up 4× with a "sped up" mark; never leave more than 2 s of waiting.
4. Mark every frame with private data for a blur or a cut.

The parts of this job are the steps of the demo, each with the stretch of the recording it uses; the finished file goes in `deliverables`:

```json
{
  "rows": [
    {
      "id": "step-1",
      "title": "Open the invoice list",
      "in_s": 4.5,
      "out_s": 11,
      "hook": "The finished invoice, for one second",
      "why": "Shows where the task starts"
    },
    {
      "id": "step-2",
      "title": "Pick the customer",
      "in_s": 15,
      "out_s": 27,
      "why": "The one choice that matters"
    },
    {
      "id": "step-3",
      "title": "Send it",
      "in_s": 31,
      "out_s": 39.5,
      "why": "The result the viewer came for"
    }
  ],
  "deliverables": [
    {
      "id": "demo",
      "title": "Send your first invoice",
      "length_s": 27
    }
  ]
}
```

```sh
mycs doc put storyboard plan --file work/plan.json --title "Step list"
mycs gate open storyboard --title "Show these <N> steps?"
mycs wait
```

## Production (W3)

`mycs stage W3`. Show the narration and each zoomed step when it is ready, and say what you write by hand (`mycs work start "Placing the zooms" --part step-2`, then `mycs work end <work>`):

```sh
mycs show <narration_id> --title "The narration"
mycs show <zoomed_id> --part step-2 --title "The zoom on the customer field"
```

- Narration: the user's voice when it is clear, else the sub-workflow **voiceover** on the step list's lines (about 130 words per minute for a tutorial). Clean the user's voice of keyboard and room noise first; the result is an audio track at the target loudness, which replaces the recording's own sound (`mycs craft show techniques/voice-cleanup`):

```sh
mycs run audio.clean --source <recording_id> --lufs -16 --slot narration
```

- Zooms: write the timed zooms of each step to a file (a `region` box or a click point, with its start and end) and run `mycs run video.zoom --source <recording id> --zooms work/zooms.json` (`mycs craft show techniques/screen-zoom`). Its `zoom_targets` check proves each zoom shows its whole region; keep to the zoom rules below.
- Join the zoomed steps and title cards with an edit list, the clips' own sound at `level_db` −60 and the cleaned narration as the one track (`mycs craft show techniques/assemble-edit-list`), rendered with `mycs run video.assemble --list <list id> --deliverable demo` (the id in `deliverables`). Callouts drawn in code stay a Remotion composition (sub-workflow **motion**), placed in the list as a clip.
- Zoom rules: never crop to less than half the recording's width (text goes soft); ease in and out over 0.3 to 0.5 s; hold the zoom while the viewer reads.
- Callouts: at most 2 on screen at a time; an arrow or a box on the clicked element, in for the click and 1 s after.

## Post (W4)

`mycs stage W4`. Captions: the sub-workflow **captions** with the transcript of the narration; put them at `top` when the step's action sits in the bottom of the screen (a taskbar, a dock, a form's submit button), else `bottom`.

## Review (W5)

The sub-workflow **review-rounds**. The reviewer checks at the final size: every UI text the viewer must read is readable; each step visible from start to result; no private data in any frame; no dead time over 2 s; callouts point at the right element; narration matches what is on screen at that moment.

## Delivery (W6)

`mycs stage W6`. Deliver the approved version with `mycs run deliver.file --kind video --source <version id> --deliverable demo`, and the narration's subtitles with `--kind subtitles` when asked, made with `subtitles.make` before the final gate (`mycs craft show techniques/delivery-files`), then the rights log and `mycs end`. Check: 1920×1080 or the recording's own size (never upscaled), length, loudness −16 LUFS, no frame with private data.

## Wrap (W7)

The sub-workflow **wrap**: the wrap report, then the lessons. A frame that had to be blurred or cut for private data is a lesson for `gotchas/screen-demo`.

## Sizes

- **Quick**: one recording, cuts of dead time, captions; no voice, no review.
- **Standard** (default): the step list gate, zooms and callouts, narration, review.
