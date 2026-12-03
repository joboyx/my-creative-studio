---
# Adapted from OpenMontage lib/render_profile.py, skills/core/ffmpeg.md and skills/core/remotion.md
# (AGPL-3.0), the hardware render profile and its measurements; modified: the shared encoder of
# every mycs tool, more hardware families, and new measurements on this repo's tools.
id: techniques/hardware-encode
kind: technique
title: Hardware video encode
verified: 2026-12-03
sources:
  - OpenMontage lib/render_profile.py
  - OpenMontage skills/core/ffmpeg.md
  - OpenMontage skills/core/remotion.md
  - https://trac.ffmpeg.org/wiki/HWAccelIntro
  - https://www.remotion.dev/docs/hardware-acceleration
---

# Hardware video encode

Every mycs tool that encodes video (`video.cut`, `video.assemble`, `video.reframe`, `video.zoom`, `captions.burn`, `motion.render`, `deliver.platform`, `deliver.file --encode h264`) uses one encoder per machine: the hardware H.264 encoder when it passes a one-frame test encode, else libx264. The asset's settings record it as `encoder` (with `encoder_fallback` and the reason when software made the file), so you and the studio page can tell.

## Which encoder

- Tried in order: VideoToolbox on Apple Silicon; NVENC, Quick Sync, VA-API, AMF on Linux; NVENC, Quick Sync, AMF on Windows. ffmpeg lists encoders the GPU or its driver may not run, so only a test encode counts.
- The result is cached in the studio home (`cache/video-encoders.json`) per ffmpeg version, platform and CPU type. After a driver or GPU change, delete the file.
- `mycs doctor` shows the chosen encoder or why there is none.
- Force software with `"video_encoder": "software"` in the settings or `MYCS_HW_VIDEO=0`; a delivery takes `--encoder software`. With `--encoder hardware` a missing or failing encoder is an error, not a fallback.
- A hardware encode that fails runs again in libx264, with the reason recorded. `deliver.platform` also encodes again in software when the hardware file is over the preset's bit rate cap.

## Quality settings

Each family runs in its constant-quality mode at the tool's CRF: VideoToolbox `-q:v` from a measured map (CRF 18 → 80, 20 → 75, 23 → 70), NVENC `-cq`, Quick Sync `-global_quality`, AMF `-qvbr_quality_level`, VA-API `-qp`. Only the VideoToolbox map is measured; the other scales follow the CRF scale and are not measured here.

Measured on one clip (Apple Silicon, ffmpeg 8; a 10 s 1080x1920 crop of archive launch film, against its lossless encode):

| Encode                                  | Encode time | Bit rate     | VMAF  | SSIM   | PSNR     |
| --------------------------------------- | ----------- | ------------ | ----- | ------ | -------- |
| libx264 CRF 18 (tools)                  | 2.4 s       | 5,491 kbit/s | 84.67 | 0.9942 | 38.68 dB |
| VideoToolbox q 80 (tools)               | 1.3 s       | 4,765 kbit/s | 85.78 | 0.9942 | 38.68 dB |
| libx264 CRF 20, 8 Mbit/s cap (reels)    | 2.8 s       | 4,264 kbit/s | 83.77 | 0.9939 | 38.66 dB |
| VideoToolbox q 75, 8 Mbit/s cap (reels) | 1.3 s       | 2,323 kbit/s | 83.19 | 0.9936 | 38.63 dB |

The grainy, upscaled film keeps VMAF low for both; the gap between them is what counts: at the tools' setting VideoToolbox matches libx264, at the delivery setting it is 0.6 VMAF lower at about half the size. Every spec check passed with both.

Wall clock of the tools on the same Mac, one run each, software then hardware: a 30 s 1080x1920 `video.cut` 12.9 s → 5.6 s; its `captions.burn` 13.2 s → 4.8 s; its `deliver.platform` (two-pass loudness included) 13.7 s → 7.1 s; a 3 s `motion.render` of the scaffold title card 8.8 s → 5.6 s.

## Remotion

`motion.render` asks Remotion for VideoToolbox (`hardwareAcceleration: required`) when it is the machine's encoder, at 0.13 bits per pixel per frame (about 8 Mbit/s at 1080x1920 and 30 fps; Remotion's hardware path has no CRF) with half the CPU cores for OffthreadVideo decode. The two need each other: the hardware encoder frees cores, the decode threads use them. Elsewhere Remotion encodes libx264 CRF 18.

## Files you encode yourself

Use the same encoder: on a Mac with VideoToolbox, `-c:v h264_videotoolbox -q:v 80 -pix_fmt yuv420p` for a working file; see `techniques/encoding`.
