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
  - https://www.remotion.dev/docs/gl-options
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

`mycs bench` runs each heavy step on generated 10 s samples, the GPU path against the forced CPU path, and writes the machine profile to the studio home. Measured on an idle Apple M5 Pro (15 cores, 48 GB, ffmpeg 9.0.2), three runs after one warm-up run of the model rows (which downloads their models); each cell is the median of the three runs with their range in brackets.

How idle was measured: before each run no build, test or encode of other work ran (no other `node`, `vitest`, Playwright, test browser, `ffmpeg` or Python process above 20% CPU in a 1 s `top` sample), and the processes' summed `ps` CPU was under 2 cores (0.9 to 1.4). The same check ran every 4 s during each run and would have discarded a run in which such a process started; none did. Open terminal sessions kept `top` at 2.1 to 6.4 cores busy in total (mostly system time that `ps` does not show) and the load average at 6 to 11, so the load average is no measure of idle on this Mac.

| Step                                       | GPU path                                   | GPU                      | CPU path                   | CPU                      | Speed-up | SSIM GPU vs ref |
| ------------------------------------------ | ------------------------------------------ | ------------------------ | -------------------------- | ------------------------ | -------- | --------------- |
| Decode 1080p H.264                         | VideoToolbox decode, GPU frames            | 0.74 s (0.73 to 0.75)    | software decode            | 0.20 s (0.16 to 0.22)    | 0.26x    |                 |
| Analysis pass (black, freeze)              | VideoToolbox decode, copied to system RAM  | 0.77 s (0.75 to 0.85)    | software decode            | 0.46 s (0.44 to 0.53)    | 0.60x    |                 |
| Encode H.264 (CRF 18 quality)              | `h264_videotoolbox`                        | 1.18 s (1.18 to 1.19)    | `libx264`                  | 1.15 s (1.09 to 1.38)    | 0.97x    | 0.9995 (source) |
| Encode HEVC                                | `hevc_videotoolbox`                        | 1.27 s (1.27 to 1.28)    | `libx265`                  | 4.51 s (4.45 to 4.83)    | 3.53x    | 0.9993 (source) |
| Encode ProRes 422                          | `prores_videotoolbox`                      | 0.48 s (0.43 to 0.76)    | `prores_ks`                | 2.02 s (1.65 to 2.46)    | 4.20x    | 1.0000 (source) |
| `video.cut` 16:9 to 9:16                   | VideoToolbox decode and encode, GPU frames | 2.19 s (2.03 to 2.27)    | `libx264`, software decode | 1.91 s (1.73 to 1.92)    | 0.87x    | 0.9960 (CPU)    |
| `captions.burn`                            | VideoToolbox decode and encode             | 2.16 s (2.16 to 2.29)    | `libx264`, software decode | 2.92 s (2.76 to 3.46)    | 1.35x    | 0.9969 (CPU)    |
| `deliver.platform` Reels                   | VideoToolbox decode and encode, GPU frames | 2.01 s (1.98 to 2.09)    | `libx264`, software decode | 2.48 s (2.33 to 2.67)    | 1.24x    | 0.9920 (CPU)    |
| `video.assemble` 2 clips, crossfade        | VideoToolbox decode and encode             | 2.27 s (2.27 to 2.36)    | `libx264`, software decode | 1.98 s (1.64 to 2.27)    | 0.87x    | 0.9985 (CPU)    |
| `video.reframe` panning crop               | VideoToolbox decode and encode             | 1.60 s (1.57 to 1.66)    | `libx264`, software decode | 1.87 s (1.55 to 1.93)    | 1.17x    | 0.9978 (CPU)    |
| Blender turntable, 4 s at 1080x1080        | Eevee on Metal                             | 30.78 s (30.29 to 32.24) | -                          | -                        | -        |                 |
| Speech to text, about 1 min of speech      | MLX Whisper large-v3-turbo on the GPU      | 8.51 s (8.37 to 8.55)    | faster-whisper small       | 31.70 s (31.31 to 32.08) | 3.73x    |                 |
| Background removal, one 1920x1080 frame    | rembg isnet-general-use, ONNX Core ML      | 1.60 s (1.50 to 1.62)    | ONNX Runtime CPU           | 1.99 s (1.95 to 1.99)    | 1.25x    | 0.9994 (CPU)    |
| Upscale x4, one 640x360 frame              | Real-ESRGAN General x4v3, ONNX Core ML     | 0.57 s (0.56 to 0.61)    | ONNX Runtime CPU           | 1.24 s (1.23 to 1.25)    | 2.17x    | 0.9992 (CPU)    |
| Stem separation, Demucs htdemucs           | Demucs on `mps`                            | 1.69 s (1.62 to 1.75)    | Demucs on CPU              | 3.42 s (3.35 to 3.68)    | 2.02x    |                 |
| Subject finder of `video.reframe`, 4 per s | Apple Vision                               | 0.49 s (0.48 to 0.54)    | OpenCV                     | 0.72 s (0.69 to 0.91)    | 1.47x    |                 |

Every row ran on the GPU path it names; no step fell back to the CPU. `motion.render` was not measured: Remotion was not installed (`mycs motion install`). The speech row compares two models: `model auto` runs large-v3-turbo on the GPU and small on the CPU, so the GPU runs the larger model 3.7 times faster. On a busy machine (load average 8 to 15, one earlier run) the CPU paths were slower: H.264 encode 2.48 s (1.71x), `video.cut` 2.91 s (1.27x), HEVC 8.18 s (5.73x). On an idle machine `libx264` keeps up with VideoToolbox, and the gain of the hardware path is the CPU it leaves free for other work, such as the other jobs of `mycs batch`.

Job pool, `video.cut` side by side (median of the three runs): 1 job 2.03 s, 2 jobs 3.63 s, 3 jobs 4.81 s, 4 jobs 6.12 s. Throughput rises to 3 jobs and little after; the bench put the limit at 3 in two runs and at 2 in one.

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

On the same path the frames are drawn on the GPU too: Remotion's ANGLE renderer (`chromiumOptions.gl: angle`), recorded as `gl` in the asset's settings. Headless Chrome turns the GPU off by default, so without it every blur, shadow, gradient, transform and WebGL frame is drawn on the CPU. A render that fails on the GPU path runs again with Chrome's default drawing and libx264, with the reason in `encoder_fallback`. Measured on an Apple M5 Pro under load (load average 25 to 62), two runs each, alternating: an 8 s 3840x2160 composition with SVG blur filters took 36.1 and 36.7 s with CPU drawing, 12.5 and 9.3 s with GPU drawing (about 3.4x), with the same frames (SSIM 0.99985, PSNR 54.6 dB against the CPU render).

## Files you encode yourself

Use the same encoder: on a Mac with VideoToolbox, `-c:v h264_videotoolbox -q:v 80 -pix_fmt yuv420p` for a working file; see `techniques/encoding`.
