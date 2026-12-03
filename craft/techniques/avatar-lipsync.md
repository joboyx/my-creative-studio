---
# Adapted from OpenMontage skills/creative/lip-sync-usage.md, skills/creative/talking-head-gen-usage.md
# and skills/pipelines/avatar-spokesperson/executive-producer.md (AGPL-3.0); modified: for the
# paid avatar.generate and video.lipsync tools of mycs and their checks, without the local
# Wav2Lip and SadTalker models.
id: techniques/avatar-lipsync
kind: technique
title: Avatars and lip-sync
verified: 2026-12-03
sources:
  - OpenMontage skills/creative/lip-sync-usage.md
  - OpenMontage skills/creative/talking-head-gen-usage.md
  - OpenMontage skills/pipelines/avatar-spokesperson/executive-producer.md
  - mycs data/tools/avatar.generate.json
  - mycs data/tools/video.lipsync.json
---

# Avatars and lip-sync

Two tools, two inputs:

| You have                              | Tool              | Makes                           |
| ------------------------------------- | ----------------- | ------------------------------- |
| a still portrait and a voice track    | `avatar.generate` | a new talking-head video        |
| footage of the person and a new voice | `video.lipsync`   | the same footage, mouth redrawn |

Make the voice first (`speech.generate`, or the user's recording), prove it with `speech.transcribe`, then animate. The video runs as long as the audio, and so does the cost.

## Consent and labels

- A real person's face or voice only with that person's written consent. Record it in the brief.
- Where the platform or the law asks, the video says it is AI-made. Check at W0, not at delivery.

## Framing the portrait

- One face, looking into the lens, eyes level, neutral mouth (closed or slightly open), chest up. Head 30 to 45% of the frame height.
- Make it in the delivery aspect (a 9:16 portrait for vertical video): the model keeps the frame of the image.
- Even, soft light from the front; no hard shadow across the mouth. No hand, microphone, hair or glasses rim over the mouth.
- At least 512 px across the face. A small face is the first cause of a smeared mouth.
- Leave room under the chin for captions, or plan them at `top`.

## Audio prep

- Clean speech only: no music bed, no room echo, no second voice. Add the music after the lip-sync.
- Trim silence at both ends to under 0.3 s: a long silence gives a frozen face or random mouth motion.
- Loudness around −16 LUFS, peaks under −1 dBTP; whisper and shouting both sync badly.
- One paragraph per call (15 to 40 s). A shorter call costs less to redo and keeps the face stable.
- For a dub, keep the new line within 10% of the old line's length; `fal-sync-lipsync-2` cuts the output to the shorter of video and audio.

## Footage for lip-sync

- The face visible and frontal (at most about 30° off) through the whole clip; cut away shots where it turns or leaves.
- One speaker in frame. With two faces, cut to a single.
- Keep the original as the source of every language version; never lip-sync a lip-synced output.

## The checks

Each take records `decodes`, `duration` (within 0.5 s of the audio), `face` (a frontal face in at least 90% of the frames) and `av_sync` (the offset between mouth motion and loudness, pass at ±0.08 s, two frames at 25 fps). `av_sync` is `not_run` when the mouth does not follow the sound clearly enough to measure: watch that take yourself before you pass it. The face checks run OpenCV through uv (about 45 MB the first time).

## The uncanny valley: what to look for

Watch the pilot at full size, with sound, twice. Stop the run at the first of these and ask the user:

- Eyes: a stare with no blinks for more than 4 s, or blinks on a beat. Eyes that do not move with the head.
- Mouth: teeth that change shape, a tongue that never shows on "l" and "th", lips that do not close on "m", "b" and "p".
- Head: bobbing on every syllable, or no motion at all; a neck that slides against the collar.
- Edges: a halo or blur around the jaw, hair that flickers, earrings that come and go.
- Timing: the mouth starts before the voice (a negative `av_sync` offset feels worse than a late one).

Fixes, cheapest first: a better portrait (frontal, larger face, softer light), cleaner audio, a shorter paragraph, another model. Two failed takes of one paragraph: offer voice-over on b-roll instead.

## Graphics and script

- The presenter is the content: one lower third at most while they speak, no busy background.
- Write to be said: contractions, short sentences, one idea per breath, about 150 words per minute. The call to action in the last 5 s.
