---
# The story structure, reveal pacing and the rule against silent downgrades are adapted from
# OpenMontage skills/pipelines/cinematic/executive-producer.md and skills/creative/storytelling.md
# (AGPL-3.0); modified.
name: short-film
summary: A short story film of 30 seconds to 3 minutes from a written idea, with characters kept consistent from shot to shot
inputs: [text]
outputs: ['video:16x9']
size: full
layout: storyboard
gates: [brief, concept-and-budget, storyboard, pilot-take, version, final]
sub-workflows: [paid-takes, voiceover, motion, review-rounds, platform-delivery, wrap]
capabilities:
  - image.generate
  - video.generate
  - speech.generate
  - frames.contact
  - motion.preview
  - motion.render
  - music.generate
  - sfx.generate
  - audio.mix
  - video.assemble
  - deliver.file
craft:
  - principles/story-and-hooks
  - principles/editing-grammar
  - principles/shot-variety
  - principles/colour
  - techniques/image-to-video-chaining
  - techniques/video-prompting
  - principles/ai-look
proven: 0 real runs
---

# Short story film

A story with a character who wants something, an obstacle and a turn, told in shots. Generated video is costly and drifts, so this job lives on its pre-production: a locked look, a cast sheet, and a storyboard where every shot earns its place before any take is paid for.

Read [SKILL.md](../skills/my-creative-studio/SKILL.md) first. `mycs workflow show short-film` prints this with its sub-workflows and names the capabilities this machine lacks.

## Brief (W0)

```sh
mycs run start --title "<title>" --size full --workflow short-film
mycs stage W0
```

Ask:

1. The idea in one or two sentences, the genre and the feeling at the end.
2. Length (each 5 to 8 s generated shot is one take; a 60 s film is about 10 to 14 shots).
3. Dialogue or none (dialogue on screen needs lip-sync, which has no tool yet: prefer voice-over or no words).
4. The look: references the user owns or likes (described, not copied), aspect 16:9 or 2.39:1 letterboxed.
5. Budget: say the cost of a take now, so the scope fits the money.

## Concept (W1)

Three concepts (full): logline, the beat outline (setup, want, obstacle, turn, end), one style frame each, the sound plan, the cost per concept (sub-workflow **paid-takes**). Lock the promise on one video model and one image model after the pick.

## Pre-production (W2): look bible, cast, storyboard

1. **Look bible** (`mycs doc put look look --file work/look.md --title Look`): palette, light, lens and camera language, texture, what is never in frame. Every prompt repeats its key words in the same order (`principles/colour`).
2. **Cast** (`mycs doc put cast cast --file work/cast.md --title Cast`): one reference still per character from `image.generate`, approved by the user; the same description string in every prompt that shows them.
3. **Storyboard**: one row per shot with seconds, shot size, camera move, action (one per shot), sound, and the cut into the next shot. Vary the shot sizes (`principles/shot-variety`); give the turn room to breathe (`principles/editing-grammar`).

```sh
mycs doc put storyboard plan --file work/plan.json --title Storyboard
mycs gate open storyboard --title "Shoot these <N> shots for about $<cost>?" --detail "<shots, takes planned, spend so far>"
mycs wait
```

This gate is the last cheap point to change the film.

## Production (W3)

- Keyframe first, then motion, per shot (sub-workflow **paid-takes**, W3 part); chain shots that cut on action from the last frame of the shot before (`techniques/image-to-video-chaining`).
- Pilot: the first shot with the main character, end to end, at the `pilot-take` gate. It proves the look and the cast before the rest is paid for.
- Every take: a contact sheet, a `framing` check, and a check of the character against the cast sheet. A character that changes face or costume fails the take.
- Voice-over lines: the sub-workflow **voiceover**. Titles and credits: the sub-workflow **motion**.
- When a model cannot make a shot (it refuses, or two takes fail), stop and ask the user; never switch to a still or another medium in silence.

## Post (W4)

- **Sound**: a score (`music.generate`, instrumental) and sound effects (`sfx.generate`: from a prompt, or foley in sync with a take through `--video` when the model takes one), both paid and in the cost at `concept-and-budget`. One mix spec places them: voice-over lines as `voice` tracks, the score as `music` (it ducks under the voice), each effect as `sfx` at its shot time (`mycs craft show techniques/mixing-and-ducking`).

```sh
mycs run sfx.generate --model <model id> --prompt "<the sound>" --seconds <s> --slot sfx-<shot>
mycs run music.generate --model <model id> --prompt "<genre, mood, tempo, instruments>" --seconds <s> --slot score
mycs run audio.mix --spec work/mix.json --slot soundtrack
```

- **Picture**: assemble the takes with an edit list (`mycs craft show techniques/assemble-edit-list`): the takes as clips with their cuts and transitions, title and credit cards, the clips' own sound at `level_db` −60 and the mixed soundtrack as the one track. Render it with `mycs run video.assemble --list <list id> --deliverable <name>`. Grade for one look across shots (`principles/colour`): match the shots to the pilot, do not push a style the look bible does not name.

## Review (W5)

The sub-workflow **review-rounds**. The reviewer checks: the story reads without explanation (setup, want, turn, end); every shot advances it; the characters stay the same person; continuity of screen direction, light and props across cuts; no AI artefacts (`principles/ai-look`); the turn is not rushed; sound carries the mood.

## Delivery (W6)

Deliver the 16:9 master with `mycs run deliver.file --kind video --source <version id> --deliverable <name>`, then the rights log of every source and model used (`mycs run deliver.file --kind rights --deliverable rights-log`). A 9:16 cut for social goes through the `variants` workflow. Check: length, loudness −16 LUFS for the web, no frame of a rejected take.

## Wrap (W7)

The sub-workflow **wrap**: the wrap report, then the lessons. A character or look that drifted between shots is a lesson for its engine note (`--note engines/<family>`).

## Sizes

- **Standard**: one concept, a shorter film (under 45 s), one review round.
- **Full** (default): three concepts, look bible and cast gates, review rounds.
