---
name: product-promo
summary: A short promo of a product from its photos: hook, hero shots in motion, benefit lines, offer and end card
inputs: [image]
outputs: ['video:9x16', 'video:16x9', 'video:1x1']
size: standard
layout: storyboard
gates: [brief, concept-and-budget, storyboard, pilot-take, final]
sub-workflows: [paid-takes, voiceover, motion, review-rounds, platform-delivery, wrap]
capabilities:
  - image.generate
  - image.edit
  - image.cutout
  - video.generate
  - speech.generate
  - motion.preview
  - motion.render
  - frames.contact
  - deliver.platform
  - music.generate
  - audio.mix
  - video.assemble
  - video.reframe
  - deliver.file
craft:
  - principles/story-and-hooks
  - principles/shot-variety
  - techniques/image-to-video-chaining
  - techniques/video-prompting
  - principles/ai-look
checks: social-9x16
proven: 0 real runs
---

# Product promo

A 15 to 30 s promo built from the user's product photos: the product must look exactly like the real one in every shot. Generated scenes place it in use; motion graphics carry the benefit lines, the offer and the end card.

Read [SKILL.md](../skills/my-creative-studio/SKILL.md) first. `mycs workflow show product-promo` prints this with its sub-workflows and names the capabilities this machine lacks.

## Brief (W0)

```sh
mycs run start --title "<title>" --size standard --workflow product-promo
mycs stage W0
```

Ask:

1. The product photos (front, side, detail, packshot on plain ground) and their rights; the brand kit (logo, colours, font) when there is one.
2. The one thing the viewer must remember (a single benefit), the audience, and the offer or call to action, word for word.
3. Platforms and lengths (one 9:16 at 15 s is the usual first deliverable).
4. Claims and legal: which claims are approved, what must not be said, required disclaimers.
5. Voice or no voice; music mood.

## Concept (W1)

Pitch 1 concept (standard) or 3 (full), each with the hook, the 4 to 6 beats, one style frame, the sound plan and the cost (sub-workflow **paid-takes**). A strong promo structure: **hook** (problem or surprise, 0–3 s) → **product in use** → **two benefits, one per shot** → **proof** (a detail, a number, a review line) → **offer and end card** (last 3 s). Lock the promise on the video model.

## Pre-production (W2): storyboard

One row per shot: id, seconds, what the frame shows, camera move, the text on screen, the line of voice. Keep the product's look fixed: the same colour, label and shape in every prompt, and the keyframe starts from the user's photo (image to video) whenever the product is in frame. Text that must be exact (price, offer, legal) is never generated inside a picture: it goes on with **motion**.

```sh
mycs doc put storyboard plan --file work/plan.json --title Storyboard
mycs gate open storyboard --title "Shoot these <N> shots?" --detail "<one line per shot>"
mycs wait
```

## Production (W3)

- Make the pilot shot first (the hero product shot): `video.generate` from the product photo with `--image <photo_id>`, then a contact sheet. Check the product: label readable, shape and colour true, no extra parts. A product that drifts fails the take (`principles/ai-look`).
- To place the product in a new scene without regenerating it, make the first frame from the photo: `mycs run image.cutout --source <photo_id>` gives the product alone, and `mycs run image.edit --model <model id> --image <photo_id> --prompt "<the new background>"` changes what is around it (a paid call, priced at the concept gate). Then animate that frame with `video.generate --image`, and check the product in every take (`mycs craft show techniques/image-to-video-chaining`).
- Voice: the sub-workflow **voiceover** (about 2 words per second for a promo).
- Benefit lines, offer and end card: the sub-workflow **motion**; one Remotion composition per aspect, the texts in `props.json`.

## Post (W4)

- **Music**: a track the user owns, or a generated instrumental bed of the promo's length (paid; in the cost at `concept-and-budget`).
- **Soundtrack**: one mix spec with the voice lines as `voice` tracks at their shot times and the music as a `music` track that ducks under them, brought to −14 LUFS for social (`mycs craft show techniques/mixing-and-ducking`).

```sh
mycs run music.generate --model <model id> --prompt "<genre, mood, tempo, instruments>" --seconds <s> --slot music
mycs run audio.mix --spec work/mix.json --slot soundtrack
```

- **Picture**: join the takes and the rendered motion cards into one timeline with an edit list, the mixed soundtrack as its one track and the clips' own sound at `level_db` −60 (`mycs craft show techniques/assemble-edit-list`). Render it with `mycs run video.assemble --list <list id> --deliverable <name>`.

## Review (W5)

The sub-workflow **review-rounds**. The reviewer checks: the hook in the first 3 s, the product true to the photos in every shot, one benefit per shot, the offer and the call to action word for word as briefed, approved claims only, the logo and end card complete, text readable on a phone with the sound off.

## Delivery (W6)

9:16 files through the sub-workflow **platform-delivery**. A 1:1 cut of the 16:9 master keeps the product in frame with `mycs run video.reframe --source <version id> --aspect 1:1 --deliverable <name>-1x1`; 16:9 and 1:1 files go out with `deliver.file --kind video`. Check per file: length, loudness, the end card fully inside the safe zone for its last 3 s.

## Wrap (W7)

The sub-workflow **wrap**: the wrap report, then the lessons. A take that lost the product's shape or label is a lesson for its engine note (`--note engines/<family>`).

## Sizes

- **Standard** (default): one concept, the storyboard gate, a pilot shot, the review.
- **Full**: three concepts with style frames, review rounds per aspect.
