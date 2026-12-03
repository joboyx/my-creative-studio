---
id: engines/gpt-image
kind: engine
title: GPT Image (OpenAI)
verified: 2026-12-03
models: [openai-gpt-image-2]
sources:
  - https://developers.openai.com/api/docs/guides/image-generation
  - https://developers.openai.com/api/docs/pricing
  - mycs data/models.json
---

# GPT Image (OpenAI)

Text to image through the OpenAI Image API. Strong on prompt following, layouts and short text in the picture. Use it for a key frame, a product shot or a title plate where the details must match the brief.

## Limits

- `--size` 1024x1024, 1024x1536 (portrait, the closest to 9:16) or 1536x1024. Crop or extend to 1080x1920 after; plan the framing with room for that crop.
- `--quality` low, medium or high. Price by quality and size: about $0.005 to $0.006 low, $0.04 to $0.05 medium, $0.17 to $0.21 high.
- The prompt can be up to 32,000 characters. The API bills tokens; mycs reserves the guide's price plus the prompt and a margin of 200 tokens, and settles from the reported usage.
- Organisation verification can be needed before the first call. A refusal names it; tell the user.

## Prompt

Write it as a brief to an illustrator, in full sentences:

1. What the picture is for and its format ("a vertical poster frame, the subject in the top two thirds").
2. The subject with its exact facts (colours, materials, count).
3. The setting, light and style.
4. Exact text in quotes, with its place: `the sign reads "OPEN LATE" in red block letters`.

- Say where empty space must stay (for captions or a title) and the model keeps it.
- For a series, keep one style paragraph and change only the subject paragraph.

## Known failures

- Long text still breaks at low quality. Check every word on the output (OCR or a close look) before it ships.
- High quality is slow (tens of seconds) and costs about 40 times low. Find the picture at low, then make the keeper at medium or high.

## Cost tips

- Draft at low quality. Spend medium or high only on the frame that ships or that starts a video.
