---
# Adapted from OpenMontage skills/core/ffmpeg.md and skills/creative/video-stitching.md
# (AGPL-3.0), including the hardware H.264 encode and render profile measurements of the fork's
# own changes; modified: condensed for files the agent encodes with ffmpeg in mycs.
id: techniques/encoding
kind: technique
title: Encoding working files and masters
verified: 2026-12-03
sources:
  - https://trac.ffmpeg.org/wiki/Encode/H.264
  - https://ffmpeg.org/ffmpeg-codecs.html
  - OpenMontage skills/core/ffmpeg.md
  - OpenMontage skills/creative/video-stitching.md
---

# Encoding working files and masters

The mycs tools encode their own outputs. This note is for the files you make with ffmpeg yourself: a joined chain, a mix, a crop of a source for Remotion.

## Working files (feed a later step)

- **H.264, 8-bit, `yuv420p`, constant frame rate.** `-c:v libx264 -crf 10 -preset medium -pix_fmt yuv420p` keeps quality for the next encode.
- **With a hardware encoder** (`mycs doctor` shows it under Video encoder), use it: on a Mac, `-c:v h264_videotoolbox -b:v 80M` is about twice as fast for the same job. At equal quality its file is 2 to 3 times larger; fine for a working file. The mycs tools already use it (`techniques/hardware-encode`).
- Hardware decode (`-hwaccel videotoolbox`) did not help a decode-and-crop pass: the gain is in the encode. Leave decode on the CPU.
- No ProRes as a Remotion source: its 10-bit software decode made renders slower than H.264 sources.

## Masters and copies

- `-crf 18` to `20` for a master you keep; 23 is the default and fine for a review copy.
- `-movflags +faststart` so a web player starts before the whole file loads.
- AAC 48 kHz stereo at 192 kbps or more.
- Delivery files come from `deliver.platform`: it sets the size, rate and loudness per platform. A master, subtitles and other files go through `deliver.file` (`techniques/delivery-files`).

## Frame rate

- Keep the source rate through the edit. Convert once, at the end. A 24 to 30 fps conversion repeats every 4th frame; do it only when the platform needs it.
- Phone recordings and screen captures are often variable frame rate. Make them constant first (`-fps_mode cfr -r 30`), or sound drifts after a concat.

## Cut and join

- `-c copy` cuts only at keyframes: the cut lands early. Re-encode when the in point must be exact (every mycs cut does).
- The concat demuxer joins files only with the same codec, size, rate and audio layout. Probe them first (`mycs run video.probe`); re-encode the odd ones to match.
- Never mix aspect ratios in a join: crop or pad to one, never stretch.

## Check

`mycs run video.probe --source <asset_id>` on the result: duration, size, rate, codec, audio present. Look at the first and last frame (no black, no frozen frame).
