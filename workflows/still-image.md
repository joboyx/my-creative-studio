---
name: still-image
summary: One or a few still images (a poster, a key visual, a social post, a cover) from a brief, in rounds of takes and notes
inputs: [text]
outputs: [image]
size: standard
layout: rounds
part: [picture, pictures]
steps:
  - W0: Agree on the brief -> the brief, with every word on the picture
  - W1: Choose the idea -> the idea, its colours and the price
  - W2: Sketch the pictures -> the list of pictures and how each is composed
  - W3: Make the pictures -> each try as soon as it is made
  - W4: Set the text and the sizes -> each picture finished, in its size
  - W5: Review the pictures -> what the reviewer found in each picture
  - W6: Deliver the pictures -> the finished files
  - W7: Look back -> the report of the job and what it taught
gates: [brief, concept-and-budget, storyboard, final]
sub-workflows: [paid-takes, review-rounds, wrap]
capabilities:
  - image.generate
  - image.edit
  - image.cutout
  - image.upscale
  - image.design
  - image.crop
  - image.format
  - deliver.file
craft:
  - principles/composition
  - principles/colour
  - principles/typography
  - principles/ai-look
  - techniques/thumbnails-posters-carousels
  - techniques/cutout-and-upscale
  - techniques/image-sets
proven: 0 real runs
---

# Still image

A finished still: a key visual, a poster, a social post, an album or book cover, a thumbnail. Fewer moving parts than video, so the work goes into composition and rounds of notes.

Read [SKILL.md](../skills/my-creative-studio/SKILL.md) first. `mycs workflow show still-image` prints this with its sub-workflows and names the capabilities this machine lacks.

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

Write the answers down as the brief, so the user sees what you understood:

```sh
mycs doc put brief brief --file work/brief.json --title Brief
```

## Concept (W1)

One concept (standard) or three (full): the idea in one line, the composition (where the subject sits, what leads the eye), the palette, the type, and the cost (sub-workflow **paid-takes**: takes per image times the model's worst case). The model choice matters more here than anywhere: read the engine note of each candidate (`mycs models image.generate --json` names it in `craft`), above all for text in the image.

```sh
mycs stage W1
mycs doc put concepts concepts --file work/concepts.json --title Idea
```

## Pre-production (W2): the composition sketch

For a still, W2 is a composition sketch, not a storyboard: per image, the frame split (thirds, centre, diagonal), the subject's place and size, where the text goes (a calm area, inside the safe area of the platform), and the prompt you will use. The parts of this job are the pictures, and each picture is a finished file: one row per image and aspect, no `deliverables`. A picture has no times, so leave out `in_s` and `out_s`:

```json
{
  "rows": [
    {
      "id": "poster",
      "title": "The concert poster, 2:3",
      "hook": "A cello as a lighthouse",
      "why": "Subject in the lower third, the date in the calm sky"
    },
    {
      "id": "post",
      "title": "The same picture for the feed, 1:1",
      "why": "The text moves under the subject, so it has a layout of its own"
    }
  ]
}
```

```sh
mycs stage W2
mycs doc put storyboard plan --file work/plan.json --title "Composition sketch"
mycs gate open storyboard --title "Make these <N> images?"
mycs wait
```

## Production (W3)

`mycs stage W3`. The picture first, from a prompt or from the user's own photo (`mycs asset add sources/<photo> --licence <id> --source <text>`):

```sh
mycs run image.generate --model <model id> --prompt "<subject, setting, composition, light, style>" --aspect <aspect> --slot <image id>
```

`<image id>` is the id of the plan row, so each take shows under its picture. Show a photo you prepared, or a rough of the composition, the same way: `mycs show <asset_id> --part <image id> --title "First look"`.

- Two to four takes per picture, then pick; reject the rest (`mycs asset status <take_id> reject`).
- Look at each take at the size it is seen: a thumbnail must read at 320 px wide. Check `principles/ai-look` (hands, eyes, text that is not text, melted edges).
- To change part of a take (remove an object, change the sky, fill a masked area), edit it instead of generating again: `mycs run image.edit --model <model id> --image <take_id> --prompt "<the change>" --slot <image id>`. It is a paid call too, priced at the concept gate with the takes.

## Post (W4): layout, text and sizes

`mycs stage W4`. Drawing a layout by hand takes a while: `mycs work start "Setting the poster text" --part poster`, then `mycs work end <work>`.

Text that must be exact (a title, a date, a price) is never left to the model: set it in a layout with `design.render`, which also checks that it fits, stays in the safe area and has enough contrast (`mycs craft show techniques/thumbnails-posters-carousels`).

```sh
mycs run image.cutout --source <picked take_id>
mycs run design.render --spec work/<image id>.json --slot <image id>
```

- The spec places the picture, the cutout (for depth, or to put the subject over a new background), shapes and the text layers; write it in `work/` and draw it again after each note.
- A print or a large display needs more pixels than the model gives: `mycs run image.upscale --source <asset_id> --scale 4` before the layout or the crop (`mycs craft show techniques/cutout-and-upscale`). Say so at the brief when the use is print.
- One image in several aspects is a crop set: one `mycs run image.crop --source <asset_id> --size <named size> --subject <cutout asset_id> --slot <image id>-<size>` per size, or one layout per size when the text must move (`mycs craft show techniques/image-sets`).
- Make the version: `mycs version add <image id> --asset <asset_id>`.
- Then write the files that ship, before the review, so the user's pass covers them: each version in the format of its use, as a format set, `mycs run image.format --source <version asset_id> --format <web.jpg|web.webp|youtube.jpg|print.png> --slot <image id>-<format>`. Another size of the same picture is a crop of the version first (`mycs run image.crop --source <version asset_id> --size <named size> --slot <image id>-<size>`), then its format. The tool steps the quality down until the file fits the platform's limit and records the size checks. Make them again from each new version.

## Review (W5)

The sub-workflow **review-rounds**: notes pin to a region of the image. The reviewer checks at the display size: the subject reads first, the text is spelled right and readable, the palette is the brief's, no AI artefacts, nothing in the platform's covered areas.

## Delivery (W6)

`mycs stage W6`. Deliver each formatted file of the approved version into `deliver/images/`: `mycs run deliver.file --kind image --source <formatted asset_id> --deliverable <image id>`, so it counts as the picture the plan promised; a second format of the same picture gets a name of its own, `<image id>-<format>` (`mycs craft show techniques/delivery-files`). After a note, the files of the new version go out with the same commands and the same names, and take the place of the earlier ones. The rights log comes last (`mycs run deliver.file --kind rights --deliverable rights-log`), then `mycs end`.

## Wrap (W7)

The sub-workflow **wrap**: the wrap report, then the lessons. Text that a model drew wrong is a lesson for its engine note (`--note engines/<family>`).

## Sizes

- **Standard** (default): one concept, the composition gate, the review.
- **Full**: three concepts with a sketch take each, review rounds.
