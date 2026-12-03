---
# Adapted from OpenMontage .agents/skills/flux-best-practices/rules/t2i-prompting.md (AGPL-3.0);
# modified: cut down to FLUX.1 [schnell] on fal and Replicate.
id: engines/flux-schnell
kind: engine
title: FLUX.1 schnell images (Black Forest Labs)
verified: 2026-12-03
models: [fal-flux-schnell, replicate-flux-schnell]
sources:
  - https://fal.ai/models/fal-ai/flux/schnell
  - https://replicate.com/black-forest-labs/flux-schnell
  - https://docs.bfl.ai/guides/prompting_summary
  - OpenMontage .agents/skills/flux-best-practices/rules/t2i-prompting.md
  - mycs data/models.json
---

# FLUX.1 schnell images (Black Forest Labs)

The cheapest image model in the list (about $0.003 an image). Use it for drafts, mood frames, thumbnails to pick from, and start frames when the look matters more than fine detail.

## Limits

- fal takes a size preset (`--size square_hd`, `portrait_16_9` …; `portrait_16_9` is the 9:16 one) and bills per megapixel, rounded up. Replicate takes `--aspect` (`9:16` …) and bills per image.
- One image per call, PNG. `--seed` repeats a picture.
- No negative prompt: say what you want to see.

## Prompt

Subject first, then what it does, then setting, style, lighting and camera, in plain sentences:

`A ceramic teapot with a chipped blue glaze on a stone windowsill, steam rising, morning light from the left, shallow depth of field, shot on a 50 mm lens, soft film grain.`

- Put the most important thing first; later words get less weight.
- Concrete nouns and materials beat adjectives ("brushed steel", "wet asphalt", not "beautiful").
- Name the light source and its direction.
- For a series, repeat the same style and lighting sentence word for word in every prompt.

## Known failures

- Text longer than a word or two is often misspelled. Put text in later with Remotion or captions.
- Hands, crowds and small faces lose detail at 4 steps. Frame them large, or use `engines/gpt-image` or `engines/gemini-image` for the keeper.

## Cost tips

- Make 4 to 6 variants with different seeds and pick on a contact sheet; it costs less than one call of the larger models.
