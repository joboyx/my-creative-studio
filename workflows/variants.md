---
# The reframing and variant readability rules are adapted from OpenMontage
# skills/pipelines/hybrid/executive-producer.md and skills/creative/short-form.md (AGPL-3.0); modified.
name: variants
summary: Make platform cuts of one approved master video, in other aspects and lengths, with captions where the platform needs them
inputs: [video]
outputs: ['video:9x16', 'video:1x1', 'video:4x5', 'video:16x9']
size: quick
layout: batch
part: [cut, cuts]
steps:
  - W0: Agree on the brief -> the brief, with every size and length
  - W2: Plan the cuts -> the list of cuts and what each one keeps
  - W3: Make the cuts -> each cut as soon as it is made
  - W4: Check the cuts side by side -> the whole set, with captions where they are needed
  - W5: Review the cuts -> what the reviewer found in each cut
  - W6: Deliver the cuts -> the finished file of each cut
  - W7: Look back -> the report of the job and what it taught
gates: [brief, storyboard, version, final]
sub-workflows: [transcribe, pick-moments, captions, review-rounds, platform-delivery, wrap]
capabilities:
  - video.edit
  - frames.contact
  - video.measure
  - speech.transcribe
  - captions.plan
  - video.captions
  - deliver.platform
  - video.assemble
  - video.reframe
  - deliver.file
craft: [techniques/reframe-9x16, techniques/encoding, principles/composition]
checks: social-9x16
proven: 0 real runs
---

# Variants and platform cuts

One finished master (an ad, a trailer, a talk recap) becomes a set of files: each aspect the platforms need, cut-downs to shorter lengths, captions for feeds that play muted. The master is approved; this job must not change what it says. Use `clips` instead when the source is a long raw video to mine for moments.

Read [SKILL.md](../skills/my-creative-studio/SKILL.md) first. `mycs workflow show variants` prints this with its sub-workflows and names the capabilities this machine lacks.

## Brief (W0)

```sh
mycs run start --title "<title>" --size quick --workflow variants
mycs stage W0
```

Ask, in one message, only what the user has not said:

1. The master file and its rights (licence and source).
2. The matrix: which platforms, and per platform the aspect and the lengths (for example: Reels 9:16 at 30 s and 15 s; feed 1:1 and 4:5 at 30 s; web 16:9 master length).
3. Must-keeps that every cut holds: the product shot, the logo end card, the offer line, legal text and how long it must stay on screen.
4. Captions: on every vertical and square cut (most feed views are muted), or none.

Write the matrix into the brief: `"deliverables": [{"id": "reels-30", "aspect": "9:16", "length_s": 30, "platform": "reels"}]`. Bring the master in with `mycs asset add` and run the sub-workflow **transcribe** on it when it has speech.

Write the answers down as the brief, so the user sees what you understood:

```sh
mycs doc put brief brief --file work/brief.json --title Brief
```

## Plan (W2)

No concept stage: the creative is fixed. W2 is the cut list.

- Make a contact sheet of the master (`mycs run frames.contact --source <master_id> --count 12`) and mark, per shot, where the subject sits. A 16:9 shot reframed to 9:16 keeps 32% of the width: a shot with two subjects far apart, wide text, or a pan across the frame does not survive the crop. List those shots in the plan with a fix (a different moment, a static crop on the main subject, or leave the shot out of the vertical cut).
- Cut-downs: keep the hook (first 3 s), the product or payoff, and the end card. Drop middle beats whole, never trim inside a line of speech (sub-workflow **pick-moments**, sentence bounds). A 15 s cut is a new edit, not the 30 s cut sped up.
- The parts of this job are the cuts, and each cut is a finished file: write one `storyboard` row per deliverable with its in and out points in the master and `crop_x`, no `deliverables`, then the plan gate:

```json
{
  "rows": [
    {
      "id": "reels-30",
      "title": "Vertical, 30 s",
      "in_s": 0,
      "out_s": 30,
      "hook": "The spill, first frame",
      "why": "The whole story fits",
      "crop_x": 0.38
    },
    {
      "id": "reels-15",
      "title": "Vertical, 15 s",
      "in_s": 0,
      "out_s": 15,
      "hook": "The spill, first frame",
      "why": "Hook, product and end card; the middle beat goes",
      "crop_x": 0.38
    },
    {
      "id": "feed-30",
      "title": "Square, 30 s",
      "in_s": 0,
      "out_s": 30,
      "why": "The feed crops the sides; the end card is padded"
    }
  ]
}
```

```sh
mycs stage W2
mycs doc put storyboard plan --file work/plan.json --title "Variant plan"
mycs gate open storyboard --title "Make these <N> variants?" --detail "<one line per variant: id, aspect, length>"
mycs wait
```

## Production and post (W3, W4)

`mycs stage W3`. Each cut shows on the page as it is made: the row id is its `--slot` and its `--deliverable`.

- **9:16 cuts** run today: `mycs run video.cut --source <master_id> --in <in_s> --out <out_s> --crop-x <crop_x> --slot <variant id>`, then the sub-workflow **captions** with `<variant id>` as the deliverable. A master with burned-in supers in the lower third: captions at `top`.
- **Cut-downs** (a shorter length, or parts of the master joined): an edit list with the master's kept stretches as clips, at the master's size (`mycs craft show techniques/assemble-edit-list`), rendered with `mycs run video.assemble --list <list id> --deliverable <variant id>`. A 16:9 variant of a 16:9 master is this cut-down.
- **1:1 and 4:5 cuts**: `mycs run video.reframe --source <master or cut-down id> --aspect <1:1|4:5> --deliverable <variant id>` follows the subject through the crop; its `subject_in_frame` check fails when the subject leaves the frame. A frame that must keep the whole picture (a wide end card) is padded instead: an edit list at the new size with `fit: contain`. Do not fake an aspect with a 9:16 file.
- Check every variant on a contact sheet: no cut-off face, logo or legal line; the end card complete inside the frame. Then look at the set as a whole and say what you saw:

```sh
mycs stage W4
mycs show --text "<which cuts are ready, and what differs between them>" --title "The whole set"
```

## Review (W5, standard and full only)

A quick run skips W5. On a standard run, run the sub-workflow **review-rounds**. The reviewer checks each variant against the master: the same message, the hook in the first 3 s, the end card and legal text complete and long enough to read, no subject lost in the crop, captions clear of supers.

## Delivery (W6)

9:16 platform files go through the sub-workflow **platform-delivery** (`reels`, `shorts`, `tiktok`). The other aspects go out with `mycs run deliver.file --kind video --source <version id> --deliverable <variant id>`. Check per file: size and aspect, length against the matrix, loudness −14 LUFS for social, the end card in the last seconds.

## Wrap (W7)

The sub-workflow **wrap**: the wrap report, then the lessons. An aspect that lost the subject or the end card is a lesson for `gotchas/variants`.

## Sizes

- **Quick** (default): the matrix, the cuts, delivery. The files are on the page, and on a free run the final gate passes at once, unless the user set it to ask.
- **Standard**: adds the independent review; use it for more than 10 variants or a paid media buy.
