---
id: techniques/image-sets
kind: technique
title: Crop sets, format sets and colour adjustment for stills
verified: 2026-12-03
sources:
  - https://support.google.com/youtube/answer/72431
  - https://help.instagram.com/1631821640426723
  - https://ffmpeg.org/ffmpeg-filters.html
  - mycs data/image-sets.json
---

# Crop sets, format sets and colour adjustment for stills

One run of a tool makes one file. A set is several runs, one slot each, so the page shows them side by side and each file has its own checks.

## Crop set

One source, one crop per size. Give the subject as a cutout so every crop keeps it in the safe area:

```
mycs run image.crop --source <photo> --subject <cutout> --size instagram.post --slot post
mycs run image.crop --source <photo> --subject <cutout> --size instagram.story --slot story
mycs run image.crop --source <photo> --subject <cutout> --size youtube.thumbnail --slot thumbnail
```

- The named sizes and their safe areas are in `data/image-sets.json`; `WxH` (`1200x800`) gets a 5% safe inset.
- With no cutout, pass the point to keep: `--focus 0.4,0.35` (fractions of the width and height).
- A subject taller than the safe area keeps its top in the safe area: heads stay, feet go.
- `subject_in_safe` fails when the subject leaves the safe area or sits under a platform overlay (the YouTube length badge). Its evidence says when the source itself cuts the subject: then no crop helps; pick another size, or tell the user and ask for a source with more room around the subject.
- `no_upscale` fails when the source is smaller than the size: run `image.upscale` first.

## Format set

One finished image, one file per destination:

```
mycs run image.format --source <design> --format youtube.jpg --slot thumbnail-jpg
mycs run image.format --source <design> --format web.png --slot thumbnail-png
```

- Named formats: `web.jpg`, `web.webp`, `web.png`, `youtube.jpg` (2 MB limit), `print.png`, `print.jpg`. A bare `jpg`, `png` or `webp` also works.
- With a size limit (`--max-kb`), JPEG and WebP quality steps down by 5 to 50; the `bytes` check fails when the file is still too large. Make the image smaller first.
- A JPEG has no transparency: `--background` sets the colour under clear pixels.
- WebP needs an ffmpeg built with libwebp; the tool says so when it is missing.

## Colour adjustment

There is no colour tool: run ffmpeg yourself, then bring the result in.

```
ffmpeg -i in.png -vf "eq=contrast=1.06:saturation=1.12:gamma=0.97" -frames:v 1 -update 1 graded.png
mycs asset add graded.png --licence public-domain --source "graded from the moon photo"
```

- `eq`: `contrast` 1.03 to 1.10, `saturation` 1.05 to 1.20, `gamma` under 1 darkens the mid tones. Larger values look processed.
- Warm or cool a picture: `colorbalance=rm=0.04:bm=-0.04` (warmer) or the reverse.
- One look for a whole set: save a `.cube` LUT and apply it to every image with `lut3d=file=look.cube`.
- Grade before the crops and the design, so every member of the set matches.
- Keep the licence of the source on the graded copy.

## Check

Look at the set together on the page (one column per slot). Compare skin tones and the subject's place across sizes, not only each file on its own.
