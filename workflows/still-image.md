---
name: still-image
summary: One or a few still images (a poster, a key visual, a social post, a cover) from a brief, in rounds of takes and notes
inputs: [text]
outputs: [image]
size: standard
layout: rounds
gates: [brief, concept-and-budget, storyboard, final]
sub-workflows: [paid-takes, review-rounds]
capabilities: [image.generate]
needs: [image.edit, image.upscale, deliver.file]
craft: [principles/composition, principles/colour, principles/typography, principles/ai-look]
proven: 0 real runs
---

# Still image

A finished still: a key visual, a poster, a social post, an album or book cover, a thumbnail. Fewer moving parts than video, so the work goes into composition and rounds of notes.

Read [SKILL.md](../SKILL.md) first. `mycs workflow show still-image` prints this with its sub-workflows and names the capabilities this machine lacks.

## Brief (W0)

```sh
mycs run start --title "<title>" --size standard --workflow still-image
mycs stage W0
```

Ask:

1. What the image is for and where it is seen (a feed at phone size, a print at A3, a thumbnail at 320 px): that sets the size, the aspect and how bold it must be.
2. The subject and the one feeling it gives.
3. Text on the image, word for word (a title, a date, a price), and the brand kit when there is one.
4. Aspects and sizes (1:1 and 4:5 for feeds, 9:16 for stories, 2:3 for posters, 16:9 for thumbnails and headers).
5. References the user owns or likes, described; nothing to imitate a living artist's style by name.

## Concept (W1)

One concept (standard) or three (full): the idea in one line, the composition (where the subject sits, what leads the eye), the palette, the type, and the cost (sub-workflow **paid-takes**: takes per image times the model's worst case). The model choice matters more here than anywhere: read the engine note of each candidate (`mycs models image.generate --json` names it in `craft`), above all for text in the image.

## Pre-production (W2): the composition sketch

For a still, W2 is a composition sketch, not a storyboard: per image, the frame split (thirds, centre, diagonal), the subject's place and size, where the text goes (a calm area, inside the safe area of the platform), and the prompt you will use. One row per image and aspect.

```sh
mycs doc put storyboard plan --file work/plan.json --title "Composition sketch"
mycs gate open storyboard --title "Make these <N> images?"
mycs wait
```

## Production (W3)

```sh
mycs run image.generate --model <model id> --prompt "<subject, setting, composition, light, style>" --aspect <aspect> --slot <image id>
```

- Two to four takes per image, then pick; reject the rest (`mycs asset status <take_id> reject`).
- Look at each take at the size it is seen: a thumbnail must read at 320 px wide. Check `principles/ai-look` (hands, eyes, text that is not text, melted edges).
- Text that must be exact (a price, a date, a name) goes on after generation, not in the prompt, unless the model's engine note says its text is reliable and the take spells it right letter by letter. Adding text, removing an object or changing part of a take needs capability `image.edit` (no tool yet); until then, tell the user which text must be set in their own design tool.
- Make the version: `mycs version add <image id> --asset <take_id>`.

## Post (W4)

A print or a large display needs more pixels than the model gives: capability `image.upscale` (no tool yet). Say so at the brief when the use is print.

## Review (W5)

The sub-workflow **review-rounds**: notes pin to a region of the image. The reviewer checks at the display size: the subject reads first, the text is spelled right and readable, the palette is the brief's, no AI artefacts, nothing in the platform's covered areas.

## Delivery (W6)

Images have no delivery preset yet (`deliver.file`): the approved versions in `renders/<image id>/` are the files. Check per file: pixel size and aspect, file size for the platform, colour profile sRGB for screens.

## Sizes

- **Standard** (default): one concept, the composition gate, the review.
- **Full**: three concepts with a sketch take each, review rounds.
