---
# The readability, crop floor, dead-time and callout rules are adapted from OpenMontage
# skills/pipelines/screen-demo/executive-producer.md (AGPL-3.0); modified.
name: screen-demo
summary: Turn a screen recording into a clear product demo or tutorial, with zooms, callouts and a narrated or captioned walk-through
inputs: [video]
outputs: ['video:16x9']
size: standard
layout: edit-room
gates: [brief, storyboard, version, final]
sub-workflows: [transcribe, voiceover, motion, captions, review-rounds]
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
needs: [video.zoom, video.assemble, deliver.file]
craft:
  - principles/typography
  - principles/pacing
  - techniques/contact-sheet-review
  - techniques/voice-cleanup
proven: 0 real runs
---

# Screen demo

A screen recording becomes a demo a viewer can follow: each step shown, the click visible, the text on screen readable, the waiting cut out. The user records; the studio edits, zooms, labels and narrates.

Read [SKILL.md](../SKILL.md) first. `mycs workflow show screen-demo` prints this with its sub-workflows and names the capabilities this machine lacks.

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

## Pre-production (W2): the step list

1. Watch the recording through contact sheets (`mycs run frames.contact --source <source_id> --count 16`) and, when it has speech, the sub-workflow **transcribe**.
2. Write the step list as a storyboard: one row per step, with the in and out of the useful part, the region to zoom on (the part of the screen where the action is), the callout text (at most 5 words), and the narration line.
3. Mark the dead time: loading screens, typing of long text, mouse searching. Cut it or speed it up 4× with a "sped up" mark; never leave more than 2 s of waiting.
4. Mark every frame with private data for a blur or a cut.

```sh
mycs doc put storyboard plan --file work/plan.json --title "Step list"
mycs gate open storyboard --title "Show these <N> steps?"
mycs wait
```

## Production (W3)

- Narration: the user's voice when it is clear, else the sub-workflow **voiceover** on the step list's lines (about 130 words per minute for a tutorial). Clean the user's voice of keyboard and room noise first; the result is an audio track at the target loudness, which replaces the recording's own sound (`mycs craft show techniques/voice-cleanup`):

```sh
mycs run audio.clean --source <recording_id> --lufs -16 --slot narration
```

- Zooms to the action region need capability `video.zoom` (a timed crop and scale), and joining the steps needs `video.assemble`: no tool yet. The route today: a Remotion composition that plays the recording (muted, with the cleaned narration on its timeline) through `projectFile()` and zooms with a `scale` and `translate` on its container per step (`mycs craft show techniques/remotion`), with callouts drawn in code, rendered with `motion.render` (sub-workflow **motion**).
- Zoom rules: never crop to less than half the recording's width (text goes soft); ease in and out over 0.3 to 0.5 s; hold the zoom while the viewer reads.
- Callouts: at most 2 on screen at a time; an arrow or a box on the clicked element, in for the click and 1 s after.

## Post (W4)

Captions: the sub-workflow **captions** with the transcript of the narration; put them at `top` when the step's action sits in the bottom of the screen (a taskbar, a dock, a form's submit button), else `bottom`.

## Review (W5)

The sub-workflow **review-rounds**. The reviewer checks at the final size: every UI text the viewer must read is readable; each step visible from start to result; no private data in any frame; no dead time over 2 s; callouts point at the right element; narration matches what is on screen at that moment.

## Delivery (W6)

A 16:9 file has no delivery preset yet (`deliver.file`): the approved version in `renders/` is the file. Check: 1920×1080 or the recording's own size (never upscaled), length, loudness −16 LUFS, no frame with private data.

## Sizes

- **Quick**: one recording, cuts of dead time, captions; no voice, no review.
- **Standard** (default): the step list gate, zooms and callouts, narration, review.
