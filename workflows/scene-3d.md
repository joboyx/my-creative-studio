---
name: scene-3d
summary: A 3D scene (a product turntable, an architectural fly-through, a stylised world) blocked out, lit and rendered to stills or video
inputs: [text]
outputs: ['video:16x9', image, 3d]
size: standard
layout: storyboard
part: [view, views]
steps:
  - W0: Agree on the brief -> the brief in short
  - W1: Choose the look -> the look, the light and the camera in words, with a picture when there is one
  - W2: Block out the scene -> the views the job renders, with sizes and cameras
  - W3: Build the scene -> the 3D model to turn, then a small first render
  - W4: Render the views -> each view at full size
  - W5: Review the renders -> what the reviewer found in each view
  - W6: Deliver the renders -> the finished files
  - W7: Look back -> the report of the job and what it taught
gates: [brief, concept-and-budget, storyboard, pilot-take, final]
sub-workflows: [paid-takes, review-rounds, wrap]
capabilities:
  - image.generate
  - frames.contact
  - video.measure
  - scene3d.build
  - scene3d.render
  - deliver.platform
  - deliver.file
craft:
  [techniques/blender-scenes, principles/composition, principles/colour, principles/shot-variety]
proven: 0 real runs
---

# 3D scene

A scene built in 3D and rendered: a product turning on a plinth, a room the camera flies through, a stylised world for a title. 3D gives exact control of the camera, the light and the object, and the same scene renders again for every aspect.

Read [SKILL.md](../skills/my-creative-studio/SKILL.md) first. `mycs workflow show scene-3d` prints this with its sub-workflows and names the capabilities this machine lacks.

## What this machine can do

The scene is a Blender Python script you write: `scene3d.build` runs it in the user's Blender and makes a GLB, which the studio page shows in a 3D view the user can turn; `scene3d.render` renders a turntable or the scene's own camera path to video, and `scene3d.still` one frame to a PNG. Renders run on the GPU (Eevee). Blender is the user's install: when `mycs doctor` shows it missing, give the user its install line and run W0 to W2 meanwhile (brief, concept frames with `image.generate`, the block-out plan). Never install Blender yourself. Read `mycs craft show techniques/blender-scenes` before the first script.

## Brief (W0)

```sh
mycs run start --title "<title>" --size standard --workflow scene-3d
mycs stage W0
```

Ask:

1. The subject: a product (its sizes, colours and materials, photos from all sides), a space (plans, photos), or an invented world. The scripts build shapes from primitives, bevels and materials; a detailed model the user owns can be imported by the script from `work/`.
2. The outputs: a turntable video, a fly-through, stills from set cameras, or the 3D file itself (`.glb`).
3. Look: realistic or stylised, the materials, the mood of the light; references described.
4. Length, aspects, and resolution (a 4K still for print, 1080p video for the web).

Write the answers down as the brief, so the user sees what you understood:

```sh
mycs doc put brief brief --file work/brief.json --title Brief
```

## Concept (W1)

One concept (standard) or three (full): a style frame per concept from `image.generate` (sub-workflow **paid-takes**: these are the only paid parts here), the light idea (studio three-point, golden hour, night with practicals), the camera idea, and the time to render. 3D rendering is local, so its cost is time: a simple Eevee product frame at 1080×1080 takes about a second on a GPU, so a 4 s turntable takes about 2 minutes.

```sh
mycs stage W1
mycs doc put concepts concepts --file work/concepts.json --title Look
```

Show a style frame when there is one: `mycs show <style frame id> --title "The look"`.

## Pre-production (W2): the block-out

For 3D, W2 is the block-out: the objects as simple shapes with their sizes in metres, the camera positions and paths (lens in mm, height, move), the key light's direction, and per shot its frames. The parts of this job are the views, and each view is a finished file: one row per camera or shot, no `deliverables`. A still has no times. Add a row for the 3D model (`model`) only when the user asked for the 3D file: a row is a file you promise to deliver.

```json
{
  "rows": [
    {
      "id": "turntable",
      "title": "One slow turn",
      "in_s": 0,
      "out_s": 4,
      "hook": "Starts on the brass switch",
      "why": "The product page video"
    },
    {
      "id": "hero-still",
      "title": "The lamp, three-quarter view",
      "why": "The print picture"
    }
  ]
}
```

```sh
mycs stage W2
mycs doc put storyboard plan --file work/plan.json --title Block-out
mycs gate open storyboard --title "Build and render this block-out?"
mycs wait
```

## Production (W3)

Write the scene script at `work/scene3d/<name>/scene.py`: objects, then materials, then light, then the camera. Mark the set (a floor, a wall) with `obj["backdrop"] = True`: it stays still in a turntable, the auto camera frames the product without it, and the GLB leaves it out, so the page's 3D view shows the product. Writing the script is slow work by hand, so say it (`mycs work start "Modelling the lamp" --part turntable`, then `mycs work end <work>`). Build, and show the GLB under a view, so the user can turn the model on the page:

```sh
mycs stage W3
mycs run scene3d.build --script work/scene3d/product/scene.py
mycs show <glb asset> --part turntable --title "The model, to turn"
```

When the user asked for the 3D file, record each build as a version of its row too: `mycs version add model --asset <glb asset>`.

The `polygons` check fails above `--max-triangles` (default 500,000); keep a model for the page under 100,000. The `textures` check fails on an image that is neither packed nor next to the script.

Pilot (the `pilot-take` gate): one still, or a short low-resolution turntable, of the hero shot. It proves scale, light and framing in seconds:

```sh
mycs run scene3d.still --scene <glb asset> --width 540 --height 540
mycs run scene3d.render --scene <glb asset> --frames 24 --width 540 --height 540
mycs show <render asset> --part turntable --title "Small first render"
mycs gate open pilot-take --title "Render this look at full size?"
mycs wait
```

## Post (W4)

Render the full length and the stills from the approved build. A turntable is one full turn, so its last frame meets the first; a camera path plays the scene's own keyframes (`--mode camera`). Eevee is the default; `--engine cycles` (true reflections, 10 to 50 times slower) is for a hero still.

```sh
mycs stage W4
mycs run scene3d.render --scene <glb asset> --frames 120 --fps 30 --width 1920 --height 1080
mycs run scene3d.still --scene <glb asset> --width 3840 --height 2160 --engine cycles --samples 128
mycs version add turntable --asset <render asset>
mycs version add hero-still --asset <still asset>
```

Any change to the scene is an edit of the script and a new build: a render refuses a `.blend` that changed after its build. Grade lightly to the concept's palette (`principles/colour`).

## Review (W5)

The sub-workflow **review-rounds**. The reviewer checks: scale reads right (a door is 2 m), no intersecting or floating objects, no flicker or noise in motion, the product true to the user's reference, the camera moves smooth, the light matches the concept. On the page a render plays as video, and the user pins notes on it; the 3D file, when the job delivers one, turns in the 3D view.

## Delivery (W6)

`mycs stage W6`. Deliver each approved version with `mycs run deliver.file --kind <video|image> --source <version id> --deliverable <row id>`, and the `.glb`, when the user asked for it, as an archive (`--kind archive --deliverable model`, a zip you made of it; `mycs craft show techniques/delivery-files`). A vertical turntable (1080×1920) for Reels, Shorts or TikTok goes through `mycs run deliver.platform --source <render asset> --platform reels --deliverable turntable`. Then `mycs end`. Check: resolution, frame rate, a loop that loops, the GLB opens in a standard viewer.

## Wrap (W7)

The sub-workflow **wrap**: the wrap report, then the lessons. A scene script that needed a second build for its light or polygon count is a lesson for `gotchas/scene-3d`.

## Sizes

- **Standard** (default): one concept, the block-out gate, a pilot render, the review.
- **Full**: three style frames, camera options, review rounds.
