---
name: captions
summary: Plan word-highlight captions from the transcript, place them clear of faces and graphics, and burn them in as a version
capabilities: [captions.plan, video.captions, frames.contact]
craft: [techniques/word-highlight-captions, principles/typography]
---

# Captions

Burned-in captions with the spoken word on a pill, made from the transcript (sub-workflow `transcribe`) of the clip's source. Read `mycs craft show techniques/word-highlight-captions` first.

## Steps

```sh
mycs run captions.make --clip <clip_id> --transcript <transcript_id> --position <position>
mycs run captions.burn --clip <clip_id> --plan <plan_id> --deliverable <deliverable>
mycs run frames.contact --source <version_id> --count 3
mycs check record --asset <version_id> --kind looked --name captions --verdict pass --note "<what you looked at and found>"
```

- `<plan_id>` is the `asset_id` of `captions.make`; `<version_id>` is the `asset_id` of `captions.burn`, which also prints `"version":{"deliverable","version","path"}`: the file is `renders/<deliverable>/v<N>.mp4` (`.mov`, ProRes, with the setting `"intermediates": "prores"`).
- `captions.make` reads the clip's stretch of the source from a `video.cut` clip. For a clip made another way, pass `--in` and `--out`: the seconds of the source the clip covers.
- Run `captions.burn` only when all 4 checks of `captions.make` pass (`within_clip`, `min_on_screen`, `chars_per_line`, `safe_zone`).
- The version is on the page at once, under its part. When a clip is slow to caption, show the caption look first: `mycs show <contact_sheet_id> --part <deliverable> --title "The captions"`.
- On the contact sheet: the caption lines are readable, inside the frame, and cover no face and no graphic. Use `--verdict fail` and fix it when they do; when you cannot read images, record `--verdict not_run --note "cannot view images"`.

## Where the captions sit

`--position` takes `bottom` (the default: the last row at 70% of the frame height), `middle`, `top`, or a number from 0 (top) to 1 (bottom) of the platform safe zone. Every position stays inside the safe zone, which keeps clear of the platform's buttons and text; the `safe_zone` check proves it on the plan and again on the version. The position is recorded in the asset settings of both tools.

Look at the contact sheet of the clip before you plan, and move the captions off what matters:

| The frame shows, in the lower third                                   | Use                                                   |
| --------------------------------------------------------------------- | ----------------------------------------------------- |
| Nothing important (a face in the upper half, a plain background)      | `bottom`                                              |
| A lower-third, a name title or a logo bug burned into the source      | `top`                                                 |
| A lectern, a desk microphone or hands at work (a demo, an instrument) | `top`                                                 |
| A face (a tight crop of a seated speaker, a speaker low in frame)     | `top`, or a number such as `0.2` that clears the head |
| Subtitles already burned into the source                              | `top`                                                 |
| A busy top and bottom, with a calm band in the middle                 | `middle`, or the number of that band                  |

One position holds for the whole batch when the shots are alike (the pilot sets it). A clip whose framing differs gets its own position; write why to the feed: `mycs say "clip-3 captions at top" --why "the source's name title covers the bottom band"`.

To move the captions of a plan you already made, burn it again with `--position`; that makes the next version (reject the one it replaces: `mycs asset status <old_version_id> reject`):

```sh
mycs run captions.burn --clip <clip_id> --plan <plan_id> --deliverable <deliverable> --position top
```

## When a check fails

- `min_on_screen` (a caption line under 0.8 s): `captions.make` already joins a short line to a neighbour, moves words between two lines, and holds a line into the silence after it. A failure means a line at the clip start or end has no room: the cut starts or ends mid-sentence or too close to the words. Its evidence names the shortest line and its time. Move the in or out point the time points at to a sentence bound (sub-workflow `pick-moments`), cut again, reject the old take, and make the plan again from the new clip.
- `chars_per_line`: a single word longer than a row (a long compound or a URL). Shorten the cut so the word is not in it, or tell the user.
- `safe_zone`: the captions run out of the safe zone. At `bottom`, `middle` or a number this happens only when the captions are taller than the safe zone; split the moment or tell the user.
