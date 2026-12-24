---
# The pacing rules, budget split and style anchors are adapted from OpenMontage
# skills/pipelines/explainer/executive-producer.md and script-director.md (AGPL-3.0); modified.
name: explainer
summary: Explain one idea in 60 to 180 seconds with a narrated script, diagrams and motion graphics cut to the voice
inputs: [text]
outputs: ['video:16x9', 'video:9x16']
size: standard
layout: clock
part: [scene, scenes]
steps:
  - W0: Agree on the brief -> the brief in short
  - W1: Choose the angle -> the angle, a first picture of the look and the price
  - W2: Write the script and the scenes -> the script, then the scenes in time
  - W3: Make the voice and the scenes -> the voice when there is one, then each scene as it moves
  - W4: Put the video together -> the whole explainer with its sound
  - W5: Review the video -> what the reviewer found
  - W6: Deliver the video -> the finished files
  - W7: Look back -> the report of the job and what it taught
gates: [brief, concept-and-budget, storyboard, version, final]
sub-workflows:
  [voiceover, transcribe, paid-takes, motion, captions, review-rounds, platform-delivery, wrap]
capabilities:
  - speech.generate
  - speech.transcribe
  - image.generate
  - motion.preview
  - motion.render
  - captions.plan
  - video.captions
  - deliver.platform
  - music.generate
  - audio.mix
  - video.assemble
  - deliver.file
craft:
  - principles/pacing
  - principles/typography
  - principles/composition
  - techniques/remotion
  - techniques/mixing-and-ducking
  - techniques/assemble-edit-list
proven: 0 real runs
---

# Explainer

One idea, explained so a newcomer gets it: a narrated script is the clock, and each sentence gets a picture that shows what the voice says (a diagram, a labelled image, a moving chart). Motion from code carries most of it, so the diagrams stay exact.

Read [SKILL.md](../skills/my-creative-studio/SKILL.md) first. `mycs workflow show explainer` prints this with its sub-workflows and names the capabilities this machine lacks.

## Brief (W0)

```sh
mycs run start --title "<title>" --size standard --workflow explainer
mycs stage W0
```

Ask:

1. The one idea, and who watches (what they already know, what they do after).
2. The facts and sources the script may use; anything that must be exact (numbers, names, steps).
3. Length (60 to 180 s), aspect (16:9 for the web, 9:16 for feeds), voice or captions only.
4. The look: a brand kit, or "clean diagram" as the default.

Write the answers down as the brief, so the user sees what you understood:

```sh
mycs doc put brief brief --file work/brief.json --title Brief
```

## Concept (W1)

One concept (standard) or three (full): the angle (a question, a story, a before and after), the outline in 4 to 7 beats, one style frame (a Remotion still from `motion.preview`, free) and the cost. Spend goes to the voice and to any generated picture; reserve at least a third of the budget for fixes after review. Paid parts go through the sub-workflow **paid-takes**.

```sh
mycs stage W1
mycs doc put concepts concepts --file work/concepts.json --title Angle
mycs show <style frame id> --title "The look"
```

## Pre-production (W2): script, then storyboard

`mycs stage W2`.

1. **Script** (sub-workflow **voiceover**, script part): hook in the first sentence (the question the video answers), one idea per sentence, an example before the abstraction, a one-line recap at the end. At 150 words per minute a 90 s explainer holds about 225 words.
2. **Storyboard** on the script's clock: one row per sentence or two, with the seconds, the visual (diagram, chart, labelled image, text card), what moves, and the words on screen (at most 6 per card). Keep one visual system: the same palette, type and diagram style in every row.

The parts of this job are the scenes; the finished videos go in `deliverables`. One film in two sizes shares its scenes, so no row names a file:

```json
{
  "rows": [
    {
      "id": "scene-1",
      "title": "Why is the sky blue?",
      "in_s": 0,
      "out_s": 8,
      "hook": "The question, on a plain blue card",
      "why": "Asks what the viewer came for"
    },
    {
      "id": "scene-2",
      "title": "Light is a mix",
      "in_s": 8,
      "out_s": 30,
      "why": "The prism shows the parts of white light"
    },
    {
      "id": "scene-3",
      "title": "Blue scatters most",
      "in_s": 30,
      "out_s": 62,
      "why": "The answer, one arrow per colour"
    }
  ],
  "deliverables": [
    {
      "id": "sky-wide",
      "title": "Why is the sky blue, 16:9",
      "length_s": 62
    },
    {
      "id": "sky-tall",
      "title": "Why is the sky blue, 9:16",
      "length_s": 62
    }
  ]
}
```

```sh
mycs doc put storyboard plan --file work/plan.json --title Storyboard
mycs gate open storyboard --title "Approve the script and <N> scenes?" --detail "<length, scenes, paid parts>"
mycs wait
```

## Production (W3)

`mycs stage W3`. Say what you build by hand while the user waits: `mycs work start "Drawing the prism scene" --part scene-2`, then `mycs work end <work>`.

- Voice first (sub-workflow **voiceover**; show the first take with `mycs show <speech_id> --title "The voice"`): it sets the true time of every scene. Run `speech.transcribe` on each take and move the scene times to the measured word times.
- Scenes as motion (sub-workflow **motion**): one composition per scene, or one long composition with a `<Sequence>` per scene, its timing from the voice's word times. Show each scene when it first moves: a still of it with `mycs show <still_id> --part scene-2 --title "The prism, first look"`, or its render as a take (`--slot scene-2`). Diagrams and charts are drawn in code, never generated: a generated diagram cannot be trusted to be correct.
- Pictures that are not diagrams (a place, an object): `image.generate` through the sub-workflow **paid-takes**, checked against `principles/ai-look`.

## Post (W4)

`mycs stage W4`.

- **Sound**: with music under the voice (a bed the user owns, or one from `music.generate` through the sub-workflow **paid-takes**), mix the voice takes and the bed into one track first: each take a `voice` track at its scene time, the bed a `music` track that ducks under speech (`mycs craft show techniques/mixing-and-ducking`). With no music, the voice takes go on the timeline as they are.

```sh
mycs run audio.mix --spec work/mix.json --slot soundtrack
mycs show <mix_id> --part sky-wide --title "The soundtrack"
```

- The soundtrack placed on the composition's timeline (`projectFile()`, `mycs craft show techniques/remotion`) renders the whole explainer with `motion.render`. Separate renders join with an edit list, the soundtrack as its one track (`mycs craft show techniques/assemble-edit-list`), rendered with `mycs run video.assemble --list <list id> --deliverable <name>`.
- Captions: the sub-workflow **captions** on the render, with the transcript of the voice and `--in 0 --out <length>`; put them at `top` when the scenes carry text in the lower third.

## Review (W5)

The sub-workflow **review-rounds**. The reviewer checks: every claim matches the sources the user gave; each visual shows what the voice says at that moment (no picture lagging the words by more than 0.5 s); text readable at the final size; one visual system throughout; the recap lands. A wrong fact fails the version, however good it looks.

## Delivery (W6)

9:16 through the sub-workflow **platform-delivery**; the 16:9 master through `deliver.file --kind video` (same sub-workflow). Check: length, loudness (−14 LUFS for social, −16 for the web), captions inside the safe zone.

## Wrap (W7)

The sub-workflow **wrap**: the wrap report, then the lessons. A scene the user sent back for its pacing or wording is a lesson for `gotchas/explainer`.

## Sizes

- **Quick**: a voice-free explainer of text cards and diagrams, no paid parts, no review.
- **Standard** (default): voice, storyboard gate, independent review.
- **Full**: three angles at W1, review rounds.
