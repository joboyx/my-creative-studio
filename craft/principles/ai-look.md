---
# Adapted from OpenMontage skills/meta/taste-direction.md, skills/creative/video-gen-prompting.md,
# skills/creative/cinematic.md and skills/creative/broll-planning.md (AGPL-3.0); modified:
# collected into one list of the mistakes that make generated work look generated.
id: principles/ai-look
kind: principle
title: The "AI look" mistakes
verified: 2026-12-03
sources:
  - OpenMontage skills/meta/taste-direction.md
  - OpenMontage skills/creative/video-gen-prompting.md
  - OpenMontage skills/creative/cinematic.md
  - OpenMontage skills/creative/broll-planning.md
  - OpenMontage skills/creative/face-restore-usage.md
---

# The "AI look" mistakes

Viewers spot generated work by a few repeated defaults, not by the model. Check every take and the whole piece against this list.

## In the frame

- **Plastic skin and glossy everything.** Over-smooth faces, shiny surfaces, no pores, no dust. Ask for texture and imperfection: "matte", "worn", "visible skin texture", "film grain".
- **Default palettes.** Purple-to-teal gradients, orange-and-teal on everything, neon for no reason. Take the palette from the look bible.
- **Perfect symmetry and centring** in every shot. Real framing varies.
- **Everything in focus, everything lit.** No falloff, no shadow, no depth. Name one light source and its direction.
- **Broken detail.** Six fingers, merged limbs, melting objects, faces that change between frames, warped text and fake logos. Look at hands, faces and text on every take.
- **Generic people and places.** Stock-smile models in an unnamed office. Prefer real footage for real-world settings and people; generate what cannot be filmed.

## In motion

- **Slow-motion drift on everything.** Every shot floats at the same slow push-in. Vary motion, use static shots, cut on action.
- **Morphing.** Objects that flow into each other, a background that breathes. Shorter clips, simpler motion, a start frame.
- **Flicker at joins** of chained clips (`techniques/image-to-video-chaining`).

## In the edit and the sound

- **The same transition on every cut**, or a zoom on every still.
- **Wall-to-wall music** with no quiet, at one level.
- **A flat voice** reading every line with the same weight (`engines/elevenlabs`).
- **Mood words with no choices behind them:** "epic", "cinematic", "stunning" in a brief or a title card.

## The test

Show three frames to someone (or a reviewer agent) without context and ask: "made by a person or generated?" Every frame that says "generated" gets one concrete fix from the list above before it ships.
