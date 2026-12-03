---
name: scene-3d
summary: A 3D scene (a product turntable, an architectural fly-through, a stylised world) blocked out, lit and rendered to stills or video
inputs: [text]
outputs: ['video:16x9', image, 3d]
size: standard
layout: storyboard
gates: [brief, concept-and-budget, storyboard, pilot-take, final]
sub-workflows: [paid-takes, review-rounds]
capabilities: [image.generate, frames.contact, video.measure, deliver.file]
needs: [scene3d.build, scene3d.render]
craft: [principles/composition, principles/colour, principles/shot-variety]
proven: 0 real runs
---

# 3D scene

A scene built in 3D and rendered: a product turning on a plinth, a room the camera flies through, a stylised world for a title. 3D gives exact control of the camera, the light and the object, and the same scene renders again for every aspect.

Read [SKILL.md](../SKILL.md) first. `mycs workflow show scene-3d` prints this with its sub-workflows and names the capabilities this machine lacks.

## What this machine can do

Building the scene (models, materials, light, camera paths) needs capability `scene3d.build`, and rendering it needs `scene3d.render` (Blender, installed on demand). Neither has a tool yet. Run `mycs workflow show scene-3d` at the brief and tell the user what is missing. Until then, this workflow can still run W0 to W2 (brief, concept frames with `image.generate`, the block-out plan), so the 3D work starts from an approved plan.

## Brief (W0)

```sh
mycs run start --title "<title>" --size standard --workflow scene-3d
mycs stage W0
```

Ask:

1. The subject: a product (the user's 3D file, CAD export or photos from all sides), a space (plans, photos), or an invented world.
2. The outputs: a turntable video, a fly-through, stills from set cameras, or the 3D file itself (`.glb`).
3. Look: realistic or stylised, the materials, the mood of the light; references described.
4. Length, aspects, and resolution (a 4K still for print, 1080p video for the web).

## Concept (W1)

One concept (standard) or three (full): a style frame per concept from `image.generate` (sub-workflow **paid-takes**: these are the only paid parts here), the light idea (studio three-point, golden hour, night with practicals), the camera idea, and the time to render. 3D rendering is local, so its cost is time: estimate frames × seconds per frame.

## Pre-production (W2): the block-out

For 3D, W2 is the block-out: the objects as simple shapes with their sizes in metres, the camera positions and paths (lens in mm, height, move), the key light's direction, and per shot its frames. One row per camera or shot.

```sh
mycs doc put storyboard plan --file work/plan.json --title Block-out
mycs gate open storyboard --title "Build and render this block-out?"
mycs wait
```

## Production (W3, with `scene3d.build`)

Model or import the objects, then materials, then light, then cameras. Render a low-quality pilot of the hero shot (the `pilot-take` gate) before any full render: it proves scale, light and framing cheaply.

## Post (W4, with `scene3d.render`)

Render the stills and the image sequence at full quality; denoise; grade lightly to the concept's palette (`principles/colour`). A turntable loops: the last frame meets the first.

## Review (W5)

The sub-workflow **review-rounds**. The reviewer checks: scale reads right (a door is 2 m), no intersecting or floating objects, no flicker or noise in motion, the product true to the user's reference, the camera moves smooth, the light matches the concept.

## Delivery (W6)

Deliver each approved version with `mycs run deliver.file --kind <video|image> --source <version id> --deliverable <name>`, and the `.glb` when asked as an archive (`--kind archive`, a zip you made of it; `mycs craft show techniques/delivery-files`). Check: resolution, frame rate, a loop that loops, the file opens in a standard viewer.

## Sizes

- **Standard** (default): one concept, the block-out gate, a pilot render, the review.
- **Full**: three style frames, camera options, review rounds.
