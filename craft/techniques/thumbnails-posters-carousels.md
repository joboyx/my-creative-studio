---
id: techniques/thumbnails-posters-carousels
kind: technique
title: Thumbnails, posters and carousels with design.render
verified: 2026-12-03
sources:
  - https://support.google.com/youtube/answer/72431
  - https://www.w3.org/TR/WCAG22/#contrast-minimum
  - https://help.instagram.com/1631821640426723
  - mycs schemas/design.schema.json
---

# Thumbnails, posters and carousels with design.render

`design.render` draws a layout spec (JSON) to a PNG with the shipped IBM Plex Sans fonts. Write the spec in the project's `work/` folder; `schemas/design.schema.json` lists every field.

```json
{
  "size": "youtube.thumbnail",
  "background": "#05070d",
  "layers": [
    {
      "type": "image",
      "image": "<photo asset_id>",
      "box": { "x": 0, "y": 0, "width": 1280, "height": 720 },
      "opacity": 0.5
    },
    {
      "type": "shape",
      "box": { "x": 0, "y": 0, "width": 800, "height": 720 },
      "gradient": { "from": "#05070dff", "to": "#05070d00", "angle": 0 }
    },
    {
      "type": "image",
      "image": "<cutout asset_id>",
      "box": { "x": 640, "y": 0, "width": 640, "height": 720 },
      "fit": "contain"
    },
    {
      "type": "text",
      "name": "headline",
      "text": "Three tips for sharper photos",
      "box": { "x": 64, "y": 120, "width": 560, "height": 420 },
      "size": 110,
      "min_size": 72,
      "uppercase": true,
      "colour": "#ffd84d"
    }
  ]
}
```

`mycs run design.render --spec work/thumbnail.json --slot thumbnail`

Layers draw in order: images (`fit` cover or contain, `focus` for the crop point), shapes (rect or ellipse, a fill or a gradient), text. Sizes: `youtube.thumbnail` 1280×720, `instagram.post` 1080×1350, `instagram.square`, `instagram.story` 1080×1920, `instagram.carousel`, `x.post`, `linkedin.post`, `web.og`, `poster.portrait` 2400×3600, or `WxH`.

## The checks

- `text_fits`: every text layer fits its box in `max_lines`. With `min_size`, the size steps down until it fits; without it, overflow fails. Give headlines a `min_size`.
- `text_in_safe`: the letters stay inside the size's safe area (YouTube: clear of the length badge corner; story: clear of the top and bottom bars).
- `contrast`: WCAG contrast measured on the rendered pixels, letters against the pixels around them, at the worst 10%. It needs 4.5:1, or 3:1 for large text (24 px, or 18.66 px bold). Over a photo, add a scrim (a gradient shape) or a text `background` until it passes.
- `size`: the file has the size of the spec.

## Thumbnails

- One subject, one idea, three to five words. It must read at 160 px wide: look at it that small.
- A cutout of the subject over a darkened copy of the same photo gives depth. Put both in the same box so they line up.
- Bold, uppercase or tight headlines at 90 to 130 px on 1280×720. One accent colour for the key word or the kicker.
- Keep the right-bottom corner empty: the length badge covers it.
- Make two or three takes in the thumbnail slot and pick on the page.

## Posters

- One focal point, a clear order: title, then the image, then the details (date, place) small.
- Work on `poster.portrait` (2400×3600, 2:3); print sizes scale from it. Keep 5% margins for trimming.
- Two type sizes at most besides the title; align everything to one or two edges.

## Carousels

- One spec with `slides`: each slide's layers draw over the shared `layers`, then the `overlay` (a counter or a logo) draws on top of every slide. `{slide}` and `{slides}` in a text become `2` and `5`.
- One run per slide, in numbered slots so the page shows them in order:

```
mycs run design.render --spec work/carousel.json --slide 1 --slot slide-1
mycs run design.render --spec work/carousel.json --slide 2 --slot slide-2
```

- Slide 1 is the hook: big type, one image, a reason to swipe. The last slide asks for one action (save, follow, visit).
- Keep the headline position and size the same on every slide; change the content, not the layout.
- 3 to 7 slides. Each slide must make sense alone, since people swipe fast.

## Before you hand off

Look at every rendered PNG at full size and at phone size: type size, spacing between text blocks, the subject's face clear of text. The checks catch overflow and contrast, not a cramped or unbalanced layout.
