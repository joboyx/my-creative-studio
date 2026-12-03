---
# Adapted from OpenMontage tools/enhancement/bg_remove.py and tools/enhancement/upscale.py
# (AGPL-3.0); modified: the model choices and limits of the local mycs tools.
id: techniques/cutout-and-upscale
kind: technique
title: Background removal and upscaling
verified: 2026-12-03
sources:
  - https://github.com/danielgatis/rembg
  - https://github.com/xinntao/Real-ESRGAN
  - https://aihub.qualcomm.com/models/real_esrgan_general_x4v3
  - https://onnxruntime.ai/docs/execution-providers/CoreML-ExecutionProvider.html
  - OpenMontage tools/enhancement/bg_remove.py
  - OpenMontage tools/enhancement/upscale.py
---

# Background removal and upscaling

Both tools run locally through `uv` at no cost. The first run of each downloads its model once to the studio home (`cache/image-models/`): about 180 MB for the default cutout model, 5 MB for the upscaler.

## Device

`--device auto` (the default) runs the model through Core ML (the GPU and the Neural Engine) on Apple silicon, else on the CPU; `--device cpu` forces the CPU. When Core ML cannot build the model, the tool runs on the CPU and the asset settings say why (`device_note`). The settings record `backend` (`onnxruntime-coreml` or `onnxruntime-cpu`) and `device`.

- The first Core ML run of a model compiles it once into `cache/image-models/coreml/` (about 10 s for the cutout model); later runs load the compiled model.
- Measured on an 800x450 photo on Apple silicon, warm: cutout 2.1 s on Core ML against 3.3 to 11 s on the CPU; upscale x4 0.9 to 1.8 s against 4 to 5 s. Of that, the model itself is 0.2 s against about 1 s for the cutout, and 0.2 s against 1.7 s for the upscaler; the rest is start-up.
- The two paths give the same picture within rounding: SSIM 0.9996 or more and about 62 dB PSNR between the Core ML and the CPU output, for both tools. Do not redo a still on the CPU to "check" it.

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
- Speed on a laptop CPU: about 5 s for a 640 px image at x2. Time grows with the output pixels: a large x4 takes minutes on the CPU, about a tenth of that on Core ML.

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
