---
# Adapted from OpenMontage .agents/skills/minimax-h3/SKILL.md (AGPL-3.0); modified: cut down to
# the fal text-to-video route of the mycs model list.
id: engines/minimax-h3
kind: engine
title: MiniMax H3 video (Hailuo 3)
verified: 2026-12-03
models: [fal-minimax-h3-max-turbo]
sources:
  - https://fal.ai/models/minimax/h3-max-turbo/text-to-video/llms.txt
  - OpenMontage .agents/skills/minimax-h3/SKILL.md
  - mycs data/models.json
---

# MiniMax H3 video (Hailuo 3)

`fal-minimax-h3-max-turbo` is text to video only: there is no start image. Use it for shots that need no fixed look from an earlier frame (an establishing shot, an abstract insert, B-roll).

## Limits

- `--seconds` 1 to 15 (the API takes 0.92 to 15); the output can run up to about 0.7 s longer than asked, and the reservation includes it.
- `--resolution` 480P, 768P or 1080P ($0.025, $0.04, $0.08 per second). 1080P is a refinement of a native 768P picture, so 768P is the honest master size.
- `--aspect` 21:9, 16:9, 4:3, 1:1, 3:4 or 9:16. Set 9:16 for social; the default is 16:9.
- mycs sends `prompt_expansion_mode: balanced`: fal rewrites the prompt in about a second. Write a concrete prompt so the rewrite keeps your intent.

## Prompt

Subject, then action, then camera path, then setting and lighting, in plain sentences:

`A white ceramic mug on a wooden table steams in morning light. Slow dolly-in from a medium shot to a close-up. Soft window light from the left, shallow depth of field.`

- One camera move per clip. MiniMax follows explicit camera direction well.
- Keep the motion possible in the length you ask: one action in 5 s, not a story.
- Name visual facts, not moods.

## Known failures

- No start image means no identity across clips: two calls make two different people or products. For a recurring subject, make a start frame (`image.generate`) and use an image-to-video model (`engines/seedance`, `engines/wan`).
- Text and logos in the frame render wrong.

## Cost tips

- Find the shot at 480P and 4 to 5 s (about $0.10 to $0.13), then make the keeper at 768P with the same prompt and `--seed`.
