---
id: engines/sync-lipsync
kind: engine
title: sync. lipsync-2 (lip-sync)
verified: 2026-12-03
models: [fal-sync-lipsync-2, replicate-sync-lipsync-2]
sources:
  - https://fal.ai/models/fal-ai/sync-lipsync/v2/llms.txt
  - https://replicate.com/sync/lipsync-2
  - mycs data/models.json
---

# sync. lipsync-2 (lip-sync)

Footage of a person and a new voice track in, the same footage with the mouth redrawn out. For dubbing, a changed line, or a fixed word, where the rest of the shot must stay as shot.

## Limits

- Inputs: `--video` and `--audio`. fal: both uploaded to fal storage, at most 90 MB each. Replicate: inline up to 1 MB, else through its Files API, at most 100 MB. Cut the footage to the line first with `video.cut`.
- mycs sends `sync_mode: cut_off` (and `model: lipsync-2` on fal): the output is as long as the shorter of the two inputs. A voice longer than the footage loses its end; the `duration` check against the audio then fails.
- $0.05 per second of output on both. The reservation prices the longer input; the settlement uses the billed or measured length.

## Prepare

- Cut the footage to the line, with 0.2 s of lead and tail. Match the new line's length to the old one within 10%.
- One frontal face in frame through the clip. A turn of the head over about 30° breaks the mouth.

## Known failures

- Fast head turns and hands in front of the mouth: a smeared or doubled mouth for a few frames.
- Beards and strong stubble: a soft patch around the lips. Check close-ups at full size.

## Cost tips

- Sync only the shots where the mouth is seen. Over a cutaway, the new audio needs no lip-sync.
