---
# Adapted from OpenMontage skills/meta/taste-direction.md and skills/meta/reviewer.md
# (AGPL-3.0); modified: the W1 stage of mycs, concepts, cost and the promise.
id: stages/w1-concept
kind: stage
title: 'W1 Concept: what good looks like'
verified: 2026-12-03
sources:
  - OpenMontage skills/meta/taste-direction.md
  - OpenMontage skills/meta/reviewer.md
  - OpenMontage skills/pipelines/cinematic/proposal-director.md
---

# W1 Concept: what good looks like

The concept is where the money is decided. Ends with: one concept picked, the budget approved, the promise locked.

## Good concepts

- **2 or 3 real choices**, not one idea in three colours. Each differs in approach (live footage vs generated vs motion graphics, or one long shot vs fast montage) and says what it gives up.
- **A design read per concept:** one sentence of what it should feel like and why, tied to the audience and platform ("calm and exact, for a buyer who compares specs"), not adjectives alone.
- **Three dials:** visual variety, motion intensity and information density, 1 to 10 each. They explain the later choices: high motion and low density means short kinetic beats.
- **A style frame or mood board** per concept: one reference still per scene family, made cheaply (`engines/flux-schnell`) or found.
- **A sound plan:** voice (which model and voice), music (style, tempo), effects.
- **A cost per concept** from `mycs models <capability> --json`: takes per shot × seconds × price, plus retakes (count 2 per hero shot). Name the model and why.

## The promise

What the user approves is what ships: model, length, format, motion. Lock it with `mycs promise lock` before the concept gate. Swapping the model later needs the user's pass again; never downgrade quietly (a promised video turning into a slideshow of stills).

## Review it

- Swap test: replace the topic in each concept. If it still fits, it is generic.
- Is every paid step in the cost? Is the cost inside the user's budget with room for retakes?
- Read the engine note of each model you picked before the gate (`mycs craft show <engine note>`): its limits can kill a concept (no start image, no 9:16, 5 s cap).
- Ask at the gate with the cost in the question: `mycs gate open concept-and-budget --title "<concept>, about $<cost>?"`.
