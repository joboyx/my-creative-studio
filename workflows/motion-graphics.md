---
name: motion-graphics
summary: Motion graphics from code (kinetic type, animated charts, title sequences, logo stings), previewed live and rendered locally
inputs: [text]
outputs: [video]
size: quick
layout: rounds
part: [scene, scenes]
steps:
  - W0: Agree on the brief -> the brief, with every word on screen
  - W2: Plan the scenes -> the scenes in time, then a first moving preview
  - W3: Animate -> a live preview after each change
  - W4: Render -> the finished animation
  - W5: Review the animation -> what the reviewer found
  - W6: Deliver the animation -> the finished file
  - W7: Look back -> the report of the job and what it taught
gates: [brief, storyboard, version, final]
sub-workflows: [motion, review-rounds, platform-delivery, wrap]
capabilities:
  - motion.preview
  - motion.render
  - frames.contact
  - deliver.platform
  - deliver.file
  - music.generate
  - sfx.generate
  - audio.mix
craft:
  - techniques/remotion
  - principles/typography
  - principles/pacing
  - principles/colour
  - techniques/mixing-and-ducking
checks: social-9x16
proven: 0 real runs
---

# Motion graphics

Animation written as Remotion code: kinetic type, an animated chart, a title sequence, a logo sting, a set of lower thirds. Everything is local and exact, so this job is the fastest to iterate: the user watches a live preview and pins notes, and the agent changes code or props.

Read [SKILL.md](../skills/my-creative-studio/SKILL.md) first. `mycs workflow show motion-graphics` prints this with its sub-workflows and names the capabilities this machine lacks.

## Brief (W0)

```sh
mycs run start --title "<title>" --size quick --workflow motion-graphics
mycs stage W0
```

Ask:

1. What it is (a title card, a chart, a sequence of type) and what it must say, word for word; for a chart, the data and its source.
2. Length, aspect and frame rate (30 fps unless the edit it goes into says otherwise).
3. The look: brand kit (fonts, colours, logo files) or a direction; a transparent background when it goes over video.
4. Sound: none, a track the user supplies, free effects and music from `mycs run source.search --kind sfx|music` (`mycs craft show techniques/sounds-and-memes`), or generated music and sound effects (`music.generate`, `sfx.generate`; paid, so a `standard` run) mixed into one track with `mycs run audio.mix --spec work/mix.json --slot soundtrack` (`mycs craft show techniques/mixing-and-ducking`), which goes on the composition's timeline.

Write the answers down as the brief, so the user sees what you understood:

```sh
mycs doc put brief brief --file work/brief.json --title Brief
```

## Pre-production (W2): the animatic

For motion, W2 is an animatic plan: one row per scene with its seconds, what is on screen, how it enters and leaves (ease, direction, duration), and the text. Text holds at least 0.3 s per word on screen (sub-workflow **motion**, type and timing). Keep to a few moves used again and again: a consistent system beats a new trick per scene. The parts of this job are the scenes; the finished file goes in `deliverables`:

```json
{
  "rows": [
    {
      "id": "scene-1",
      "title": "The title",
      "in_s": 0,
      "out_s": 2.5,
      "hook": "The name lands on the first beat",
      "why": "Says whose chart this is"
    },
    {
      "id": "scene-2",
      "title": "The bars grow",
      "in_s": 2.5,
      "out_s": 7,
      "why": "The number the viewer keeps"
    },
    {
      "id": "scene-3",
      "title": "The logo",
      "in_s": 7,
      "out_s": 9,
      "why": "Ends on the brand"
    }
  ],
  "deliverables": [
    {
      "id": "chart",
      "title": "Bakery sales in 9 seconds",
      "length_s": 9
    }
  ]
}
```

```sh
mycs stage W2
mycs doc put storyboard plan --file work/plan.json --title Animatic
mycs gate open storyboard --title "Animate these <N> scenes?"
mycs wait
```

On a quick run, put the plan and one preview on the page before you open the storyboard gate. The run is free, so the gate passes at once and the user looks at them on the page when they want to; it waits for them only when they set it to ask.

## Production (W3)

`mycs stage W3`. Writing the first composition is slow work by hand: `mycs work start "Animating the bars" --part scene-2`, then `mycs work end <work>`. Each preview is a version (`--deliverable chart`, the id in `deliverables`), so the page plays it at once.

The sub-workflow **motion**: `mycs motion init <name>`, write the compositions, `motion.preview` after each change. Put all text, colours, data and timings in `props.json`. For a chart, compute every bar and label from the data in props, never by hand.

## Post (W4)

`mycs stage W4`. `motion.render` when the user is happy with the preview: it records the version with its checks (`duration`, `size`, `black_frames`, `audio`, `sound-source`; with no sound file in the props, the last passes on a silent render and fails on one with sound). A frame at a beat change can show a half-drawn state: make a contact sheet of the render (`mycs run frames.contact --source <version_id> --count 8`) and look at it.

## Review (W5, standard and full only)

The sub-workflow **review-rounds**. The reviewer checks: every word spelled right and on screen long enough to read twice, the data in the chart matches its source, easing smooth (no jumps, no linear moves unless intended), the type inside the safe zone, the colours the brand's.

## Delivery (W6)

A 9:16 render for a feed goes through the sub-workflow **platform-delivery**. Other aspects go out with `mycs run deliver.file --kind video --source <version id> --deliverable <name>`; a render that goes into another edit is placed as a clip in that edit's list (`video.assemble`) and is not delivered on its own.

## Wrap (W7)

The sub-workflow **wrap**: the wrap report, then the lessons. A preview note that changed the timing or the type is a lesson for `gotchas/motion-graphics`.

## Sizes

- **Quick** (default): animatic, preview rounds, render. No paid call, no independent review.
- **Standard**: adds the independent review; use it for anything over 60 s or for a public launch.
