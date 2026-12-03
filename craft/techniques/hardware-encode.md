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

Every mycs tool that encodes video (`video.cut`, `video.assemble`, `video.reframe`, `video.zoom`, `captions.burn`, `motion.render`, `deliver.platform`, `deliver.file --encode h264`) uses one encoder per machine: the hardware H.264 encoder when it passes a one-frame test encode, else libx264 (a ProRes intermediate: the ProRes engine, else `prores_ks`). The asset's settings record it as `encoder` (with `encoder_fallback` and the reason when software made the file), so you and the studio page can tell.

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

## Decode and frames on the GPU

On Apple Silicon the first test also decodes a few frames of H.264, HEVC and ProRes with VideoToolbox (`-hwaccel videotoolbox`) and tests `scale_vt` and `transpose_vt`; the cache records what passed. An encode decodes with VideoToolbox when its input's codec passed. When every filter of the step has a GPU form (crop, `scale_vt`, `setsar`, `fps`) and the encoder is a VideoToolbox one, the frames stay on the GPU from decoder to encoder; a step with a CPU filter (the caption overlay, `drawtext`, `pad`, the reframe's moving crop) gets them copied to system memory first. A failed hardware decode runs again with software decode. The asset's settings record `decoder` (`videotoolbox` or `software`), `frames` (`gpu` or `system`) and `decoder_fallback`.

The analysis passes (black and freeze detection, the picture box, scene cuts, contact sheets) read every frame on the CPU, so the copy costs more than the decode saves: on the machine measured below they decode in software, and `mycs bench` switches them to VideoToolbox (`analysis_decode` in the machine profile) only where that measured faster.

## Intermediates: H.264 by default, ProRes on request

A step whose output only feeds a later step (`video.cut`, `captions.burn`, `video.assemble`, `video.reframe`, `video.zoom`) writes an intermediate. By default it is H.264 on the hardware encoder at the tools' CRF 18 quality (VideoToolbox `-q:v 80`: SSIM 0.9995 against its source in the bench), which the page plays as it is. H.264 is the default because it measured faster end to end (the clips job below); it costs three lossy encodes per clip instead of one.

With the setting `"intermediates": "prores"` (for a quality-first job) the step writes ProRes 422 with 16-bit PCM sound in a `.mov`: on the VideoToolbox ProRes engine when it passed its test, else `prores_ks`. A clip is then encoded lossy once, at delivery. Fed from system memory, the engine gets 10-bit 4:2:2 (`p210le`): fed 8-bit 4:2:0 it measured SSIM Y 0.972 against its source, fed 10-bit 0.99996. Each intermediate gets an H.264 preview at most 960 px on its long side (CRF 26, AAC 128 kbit/s) that the studio page and shared snapshots play, since browsers other than Safari do not play ProRes. `mycs end` removes the run's ProRes intermediates and prints the space freed; the setting `"keep_intermediates": true` keeps them. ProRes takes about 20 times the space of the H.264 file (a 24 s 1080x1920 clip: 207 MB against 9 MB).

## Side by side and `mycs bench`

`mycs batch <file>` runs independent jobs (one clip's cut, captions and burn) side by side, each step a separate `mycs` process under the same rules. The job limit comes from `mycs bench` (the job count where throughput stops rising), else 2 on Apple Silicon and a quarter of the CPU cores elsewhere; the setting `jobs` caps it. On Apple Silicon the H.264 encoder is one engine, so two H.264 encodes take about twice as long as one; the ProRes engine and the CPU filters gain from 2 jobs.

`mycs bench` runs each heavy step on generated 10 s samples, the GPU path against the forced CPU path, and writes the machine profile to the studio home. Measured on an Apple M5 Pro (ffmpeg 9.0.2, load average 8 to 15 from other work, one run):

| Step                                | GPU     | CPU    | Speed-up | SSIM GPU vs ref |
| ----------------------------------- | ------- | ------ | -------- | --------------- |
| Decode 1080p H.264                  | 1.06 s  | 0.45 s | 0.43x    |                 |
| Analysis pass (black, freeze)       | 1.38 s  | 0.93 s | 0.67x    |                 |
| Encode H.264 (CRF 18 quality)       | 1.45 s  | 2.48 s | 1.71x    | 0.9995 (source) |
| Encode HEVC                         | 1.43 s  | 8.18 s | 5.73x    | 0.9993 (source) |
| Encode ProRes 422                   | 0.51 s  | 2.33 s | 4.57x    | 1.0000 (source) |
| `video.cut` 16:9 to 9:16            | 2.30 s  | 2.91 s | 1.27x    | 0.9937 (CPU)    |
| `captions.burn`                     | 3.58 s  | 5.45 s | 1.52x    | 0.9979 (CPU)    |
| `deliver.platform` Reels            | 2.23 s  | 3.24 s | 1.46x    | 0.9920 (CPU)    |
| `video.assemble` 2 clips, crossfade | 3.04 s  | 4.99 s | 1.64x    | 0.9990 (CPU)    |
| `video.reframe` panning crop        | 2.84 s  | 4.81 s | 1.69x    | 0.9989 (CPU)    |
| Blender turntable, 120 frames Eevee | 40.12 s | -      | -        |                 |

Job pool, `video.cut` side by side: 1 job 2.40 s, 2 jobs 2.85 s, 3 jobs 4.04 s, 4 jobs 5.48 s: the limit is 2.

On a real job the gain is smaller than the rows suggest. Three captioned clips (24 to 36 s) from an 800x450 archive speech, cut, captioned and delivered to Reels and Shorts, one run each on the same Mac while other work kept the load average between 8 and 41, so the numbers move by several seconds:

| Pipeline                                            | Load average | End to end |
| --------------------------------------------------- | ------------ | ---------- |
| Before: H.264 intermediates, no GPU decode          | 10 to 14     | 61.9 s     |
| ProRes intermediates with previews                  | 8 to 14      | 69.0 s     |
| ProRes intermediates, `mycs batch` (2 jobs)         | 8 to 13      | 64.1 s     |
| Hardware H.264 intermediates, GPU decode (default)  | 13 to 18     | 66.0 s     |
| Hardware H.264 intermediates, `mycs batch` (2 jobs) | 13 to 17     | 54.6 s     |
| Before, again, back to back with the next row       | 12 to 41     | 104.1 s    |
| Hardware H.264 intermediates, back to back          | 20 to 41     | 71.2 s     |

A ProRes cut is faster (1.2 s against 2.2 s for 24 s), but a caption burn of a ProRes clip is slower (3.0 s against 2.4 s: the CPU overlay of 10-bit 4:2:2 frames costs more than the encode saves), each preview adds an encode, and the three clips left 3.6 GB of intermediates. So H.264 is the default, and `mycs batch` gives the clear gain: the clips' jobs side by side. ProRes buys one lossy encode per clip instead of three, not speed.

## Remotion

`motion.render` asks Remotion for VideoToolbox (`hardwareAcceleration: required`) when it is the machine's encoder, at 0.13 bits per pixel per frame (about 8 Mbit/s at 1080x1920 and 30 fps; Remotion's hardware path has no CRF) with half the CPU cores for OffthreadVideo decode. The two need each other: the hardware encoder frees cores, the decode threads use them. Elsewhere Remotion encodes libx264 CRF 18.

## Files you encode yourself

Use the same encoder: on a Mac with VideoToolbox, `-c:v h264_videotoolbox -q:v 80 -pix_fmt yuv420p` for a working file; see `techniques/encoding`.
