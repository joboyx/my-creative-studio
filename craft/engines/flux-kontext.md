---
id: engines/flux-kontext
kind: engine
title: FLUX.1 Kontext and Fill image edits (Black Forest Labs)
verified: 2026-12-03
models: [fal-flux-kontext-pro, fal-flux-pro-fill]
sources:
  - https://fal.ai/models/fal-ai/flux-pro/kontext
  - https://fal.ai/models/fal-ai/flux-pro/v1/fill
  - https://docs.bfl.ml/kontext/kontext_image_editing
  - mycs data/models.json
---

# FLUX.1 Kontext and Fill image edits (Black Forest Labs)

Two paid edit models through fal, both run with `mycs run image.edit`. Try the free local tools first: `image.cutout` removes a background, `image.upscale` enlarges, and ffmpeg adjusts colour (`techniques/image-sets`).

| Model                  | Use it to                                                 | Price                                      |
| ---------------------- | --------------------------------------------------------- | ------------------------------------------ |
| `fal-flux-kontext-pro` | change a whole image by instruction: sky, season, style   | $0.04 an image                             |
| `fal-flux-pro-fill`    | repaint only a masked area: remove an object, fill a hole | $0.05 a megapixel of the input, rounded up |

## Kontext: edit by instruction

`mycs run image.edit --model fal-flux-kontext-pro --image <asset_id> --prompt "change the sky to a clear dusk blue, keep everything else the same" --slot hero`

- Say what changes, then what stays: "keep the person, the pose and the framing the same".
- One change per call. Chain calls for several changes; Kontext keeps a person consistent across chained edits.
- Name things by what they look like ("the red mug on the left"), not by "it" or "the object".
- For text in the image, quote the old and the new text: `replace "OPEN" with "SALE"`. The case you write is the case you get.
- The output is about 1 megapixel whatever the input size. Run `image.upscale` on the result before a large crop or a poster.
- `--aspect` changes the canvas (3:7 to 7:3). Leave it out to keep the input's shape.

## Fill: inpaint a mask

`mycs run image.edit --model fal-flux-pro-fill --image <asset_id> --mask <asset_id> --prompt "an empty wooden table top"`

- The mask is the size of the image: white where the model paints, black where it keeps. Draw it with ffmpeg (`drawbox`) or from a cutout's alpha.
- Make the mask about 10 to 20 px larger than the object, or its outline stays.
- Prompt what should be there, not what to remove: "empty sky", not "no bird".
- The cost grows with the input size: crop to the area you need first, then lay the result back with `design.render`.

## Known failures

- Small text and logos come back misspelled. Put text in with `design.render`.
- Fill matches the light of the mask's edge; a hard shadow across the edge gives a seam.

## Check

The tool records a `decodes` check. Look at the result next to the input at full size: edges of the change, faces, text.
