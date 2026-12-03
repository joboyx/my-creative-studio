---
# The pitfalls (uncanny valley, graphics overload, unnatural scripts, a missing call to action) are
# adapted from OpenMontage skills/pipelines/avatar-spokesperson/executive-producer.md
# (AGPL-3.0); modified.
name: avatar-spokesperson
summary: A presenter speaks a script to camera, as a generated avatar or a still photo brought to life, with captions
inputs: [text]
outputs: ['video:9x16', 'video:16x9']
size: standard
layout: clock
gates: [brief, concept-and-budget, storyboard, pilot-take, final]
sub-workflows:
  [voiceover, transcribe, paid-takes, captions, motion, review-rounds, platform-delivery, wrap]
capabilities:
  - speech.generate
  - speech.transcribe
  - image.generate
  - frames.contact
  - captions.plan
  - video.captions
  - deliver.platform
  - avatar.generate
  - video.lipsync
  - video.assemble
  - deliver.file
craft:
  [
    principles/pacing,
    principles/ai-look,
    techniques/avatar-lipsync,
    techniques/word-highlight-captions,
  ]
checks: social-9x16
proven: 0 real runs
---

# Avatar spokesperson

A presenter on camera says a short script: a product update, a course intro, an announcement. The presenter is a generated person or a photo of someone who agreed to it, driven by a generated voice. The presenter is the content: graphics stay light.

Read [SKILL.md](../skills/my-creative-studio/SKILL.md) first. `mycs workflow show avatar-spokesperson` prints this with its sub-workflows and names the capabilities this machine lacks.

## Brief (W0)

```sh
mycs run start --title "<title>" --size standard --workflow avatar-spokesperson
mycs stage W0
```

Ask:

1. The message and the one action the viewer takes after (the call to action, word for word).
2. The presenter: a generated person (describe age range, style, setting) or a real person's photo, with that person's written consent to be animated and voiced. A real person's voice may only be cloned with their consent too.
3. Length (30 to 90 s works best), aspect, captions on or off.
4. Where it is shown: an avatar video must say it is AI-made where the platform or the law asks for it.

## Concept (W1)

One concept: the presenter still (an `image.generate` portrait, or the user's photo), the voice sample (one `speech.generate` line), the setting and the cost (sub-workflow **paid-takes**). Show the still and play the sample at `concept-and-budget`: the user judges the face and the voice before anything else is paid for.

## Pre-production (W2): script

The sub-workflow **voiceover**, script part. A spokesperson script is spoken, not written: contractions, short sentences, one idea per breath, the call to action in the last 5 s. About 150 words per minute.

```sh
mycs doc put script script --file work/script.md --title Script
mycs gate open storyboard --title "Approve the script (<N> words, about <s> s)?"
mycs wait
```

## Production (W3)

1. Voice: the sub-workflow **voiceover**, one take per paragraph, each proved by its transcript.
2. Presenter video: a talking head driven by the voice, one paid take per paragraph (sub-workflow **paid-takes**; read `mycs craft show techniques/avatar-lipsync` first). The portrait is the approved still, the audio the paragraph's voice take; the video runs as long as the audio, and the cost follows that length:

   ```sh
   mycs run avatar.generate --model <model id> --image <portrait asset> --audio <voice asset> --slot presenter-1
   ```

   Its checks: `duration` against the audio, `face` in the frames, and `av_sync`, the offset between the mouth and the sound. An `av_sync` that did not run (a weak mouth signal) needs the user's eye at review, not a pass.

3. Pilot: the first paragraph, end to end, at `pilot-take`. Judge the mouth against the words, the eyes (blinks, no stare), the head movement, the hands if in frame. An uncanny pilot stops the run: ask the user, offer voice-over on b-roll instead.
4. A changed line on a take that is already right: redraw only the mouth on the new voice with `video.lipsync`, instead of a new avatar take:

   ```sh
   mycs run video.lipsync --model <model id> --video <presenter asset> --audio <new voice asset> --slot presenter-1
   ```

## Post (W4)

- Captions: the sub-workflow **captions** with the transcript of the voice. A presenter framed from the chest up has the face in the upper half: `bottom` is usually right; a tight head shot needs `top` or a number that clears the chin.
- A name title or a call-to-action card: the sub-workflow **motion**; with a lower third on screen, move the captions to `top` for its seconds' clip, or keep the title above the caption band.
- Join the paragraphs into one video with an edit list: the paragraph takes in order, a title card if asked (`mycs craft show techniques/assemble-edit-list`), rendered with `mycs run video.assemble --list <list id> --deliverable <name>`. Caption the joined version, not the parts.

## Review (W5)

The sub-workflow **review-rounds**. The reviewer checks: lip-sync within 2 frames, natural eyes and head, no uncanny moment, the script said word for word, the call to action clear, captions readable and off the face, any required AI label present.

## Delivery (W6)

The sub-workflow **platform-delivery** for 9:16; a 16:9 master through `deliver.file --kind video`. Check: loudness, length, captions inside the safe zone.

## Wrap (W7)

The sub-workflow **wrap**: the wrap report, then the lessons. A lip-sync or voice that needed a retake is a lesson for its engine note (`--note engines/<family>`).

## Sizes

- **Standard** (default): one presenter, one voice, script gate, pilot, review.
- **Full**: two or three presenter and voice options at W1, review rounds.
