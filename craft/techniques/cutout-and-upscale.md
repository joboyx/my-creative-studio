---
# Adapted from OpenMontage tools/enhancement/bg_remove.py and tools/enhancement/upscale.py
# (AGPL-3.0); modified: the model choices and limits of the local mycs tools.
id: techniques/cutout-and-upscale
kind: technique
title: Background removal and upscaling on the CPU
verified: 2026-12-03
sources:
  - https://github.com/danielgatis/rembg
  - https://github.com/xinntao/Real-ESRGAN
  - https://aihub.qualcomm.com/models/real_esrgan_general_x4v3
  - OpenMontage tools/enhancement/bg_remove.py
  - OpenMontage tools/enhancement/upscale.py
---

# Background removal and upscaling on the CPU

Both tools run locally through `uv` at no cost. The first run of each downloads its model once to the studio home (`cache/image-models/`): about 180 MB for the default cutout model, 5 MB for the upscaler.

## Order

Upscale first, then cut out: the cutout of a larger image has cleaner edges. Crop sets and designs then use both.

```
mycs run image.upscale --source <photo> --scale 2
mycs run image.cutout --source <upscaled>
```

## Upscale

- `--scale 4` is the model's own scale; `--scale 2` runs x4 and shrinks the result, which is sharper than a x2 resize.
- Use it when `image.crop` fails `no_upscale`, or a design places a small photo large. A 640 px photo becomes a usable 1280 px one.
- It sharpens what is there; it does not add true detail. Faces at under 100 px stay soft, and JPEG blocks can turn into texture. Start from the best source you have.
- Speed on a laptop CPU: about 5 s for a 640 px image at x2. Time grows with the output pixels: a large x4 takes minutes.

## Cut out

| `--model`               | For                                        |
| ----------------------- | ------------------------------------------ |
| `isnet-general-use`     | any subject (default)                      |
| `u2net_human_seg`       | people, when the default cuts arms or hair |
| `birefnet-general-lite` | fine edges such as hair and fur; slower    |
| `u2net`                 | the older general model                    |

- The `alpha` check fails when almost nothing, or almost everything, is kept. Then the subject does not stand out from the background: try another model, or crop the source to the subject first.
- Look at the edges on a dark and on a light background: halos show on one of them.
- A cutout is also the subject box for `image.crop --subject`: it keeps the subject in the safe area of every size.

## Check

Both record `size` and `not_blank`; the cutout also records `alpha` (the opaque share of the picture).
