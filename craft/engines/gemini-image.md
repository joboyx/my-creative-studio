---
id: engines/gemini-image
kind: engine
title: Gemini Flash Image (Google)
verified: 2026-12-03
models: [google-gemini-3.1-flash-image]
sources:
  - https://aistudio.google.com/docs/image-generation
  - https://aistudio.google.com/docs/pricing
  - mycs data/models.json
---

# Gemini Flash Image (Google)

Gemini 3.1 Flash Image ("Nano Banana 2") through the Gemini API: text to image with a native 9:16 aspect and up to 4K. Google now calls it the previous generation; it is the one in the list.

## Limits

- `--aspect` 1:1, 2:3, 3:2, 3:4, 4:3, 4:5, 5:4, 9:16, 16:9 or 21:9. `--resolution` 1K, 2K or 4K, in uppercase (`1k` is rejected). $0.067 at 1K, $0.101 at 2K, $0.151 at 4K.
- Every image carries a SynthID watermark (invisible). Say so in the rights log at delivery.
- The model always thinks before it draws; the thinking tokens are billed.

## Prompt

Describe the scene in sentences, not a list of keywords. Google's template: `A photorealistic [type of shot] of a [subject] in a [setting].` Then add light, lens and mood as visual facts.

- The more specific the prompt, the more control: name materials, colours, counts and positions.
- Legible text works for short labels, menus and diagrams. Put the exact words in quotes.
- For a 9:16 frame, ask for the aspect with `--aspect 9:16`, not in the prompt.

## Known failures

- Detail that the prompt does not name is invented: logos, labels and small print appear unasked. Say "no text, no logos" when the frame must be clean.
- A face or product made in two calls is not the same one. mycs sends no reference images yet, so keep a recurring subject to one picture and animate it, or re-check each new frame against the look bible.

## Cost tips

- Draft at 1K. Use 2K or 4K only when the frame is a final still or must survive a crop.
