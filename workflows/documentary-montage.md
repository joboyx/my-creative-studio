---
# The corpus-as-search-index, beat-before-score, diversity and hold rules are adapted from
# OpenMontage skills/pipelines/documentary-montage/executive-producer.md (AGPL-3.0); modified.
name: documentary-montage
summary: Build a montage from a body of the user's own footage, arranged by story beats and cut to music or interview audio
inputs: [video]
outputs: ['video:16x9']
size: standard
layout: edit-room
gates: [brief, storyboard, version, final]
sub-workflows: [transcribe, pick-moments, review-rounds, wrap]
capabilities:
  - speech.transcribe
  - frames.contact
  - video.measure
  - audio.beats
  - audio.mix
  - scene.detect
  - video.search
  - video.assemble
  - deliver.file
craft:
  - principles/editing-grammar
  - principles/shot-variety
  - principles/pacing
  - principles/sound-design
  - techniques/cut-on-beats
  - techniques/mixing-and-ducking
  - techniques/footage-search
  - techniques/assemble-edit-list
  - techniques/delivery-files
proven: 0 real runs
---

# Documentary montage

Many clips the user shot (a trip, an event, a year, a project) become one piece with a shape: an opening image, a build, a peak, a close. The footage is a search index, not a list: each beat of the story asks for a shot, and the best shot for that beat wins.

Read [SKILL.md](../skills/my-creative-studio/SKILL.md) first. `mycs workflow show documentary-montage` prints this with its sub-workflows and names the capabilities this machine lacks.

## Brief (W0)

```sh
mycs run start --title "<title>" --size standard --workflow documentary-montage
mycs stage W0
```

Ask:

1. The footage (a folder of clips) and its rights; people in it who did not agree to be shown.
2. What the piece is about, in one sentence, and the feeling at the end.
3. The sound bed: a music track the user has the rights to, interview audio from the footage, or natural sound only.
4. Length (2 to 4 min is typical) and aspect.

## Pre-production (W2): log the footage, then the beat sheet

1. **Log**: bring each clip in (`mycs asset add`), split it into shots (`mycs run scene.detect --source <clip_id>`), make a contact sheet with one frame per shot (`mycs run frames.contact --source <clip_id> --shots <shot list id>`), and run the sub-workflow **transcribe** on clips with speech. Write a log row per usable shot: clip, in and out, what it shows, shot size, motion, light, mood (`mycs craft show techniques/footage-search`).
2. **Beat sheet**: 5 to 8 beats (opening image, setting, people, the build, the peak, the close). Per beat, search the footage for candidates (`mycs run video.search --source <clip_id> --query "<what the beat shows>" --shots <shot list id> --transcript <transcript id>`), look at each hit on the contact sheet, then pick by fit to the beat first and visual quality second.
3. **Diversity**: no two adjacent shots with the same size, subject and motion; vary wide, medium and close (`principles/shot-variety`).
4. **Interview audio** as the spine, when there is some: pick the lines with the sub-workflow **pick-moments**, then lay shots over them.
5. **Beat map** of the music, when there is a track: its tempo, beats and downbeats, so the beat sheet puts cuts on real beat times (`techniques/cut-on-beats`):

```sh
mycs run audio.beats --source <music_id>
```

```sh
mycs doc put storyboard plan --file work/plan.json --title "Beat sheet"
mycs gate open storyboard --title "Build the montage from these <N> shots?"
mycs wait
```

## Production and post (W3, W4)

- Cut to the sound: on the music's beats in the build and the peak, on phrase ends in calm parts (`techniques/cut-on-beats`); hold shots longer than feels safe. Montage lives in the hold, not the jump.
- Never add narration to fill a thin edit; fix the edit (a better shot, a longer hold) instead.
- **Sound**: one mix spec makes the whole soundtrack (`mycs craft show techniques/mixing-and-ducking`): interview lines as `voice` tracks (the music ducks under them), the music as a `music` track, and natural sound from the clips as `sfx` tracks at their shot times (`from` and `to` in the clip; a clip with sound is a valid track). Natural sound under music at about −20 dB, rising for a moment that needs it (a laugh, a crowd) (`principles/sound-design`).

```sh
mycs run audio.mix --spec work/mix.json --slot soundtrack
```

- **Picture**: write the cut as an edit list (`mycs craft show techniques/assemble-edit-list`): the shots in beat order with their in and out, crossfades or dips where the beats change, title cards, every clip at `level_db` −60 (the soundtrack carries their sound), and the soundtrack as the one track from 0 s. Bring it in and render it: `mycs asset add work/cut.json --licence own-work --source "edit list" --type text`, then `mycs run video.assemble --list <list id> --deliverable <name>`. Each change is a new list and a new version.

## Review (W5)

The sub-workflow **review-rounds**. The reviewer checks: the beats read as a story without words; no visually repeated shots side by side; the peak lands on the music's peak; holds long enough to see each shot; no person shown who should not be; the colour of shots from different cameras matched.

## Delivery (W6)

Deliver the approved version as the master (`mycs run deliver.file --kind video --source <version id> --deliverable <name>`), then the rights log of the footage and music, last (`mycs run deliver.file --kind rights --deliverable rights-log`). Check: length, loudness −16 LUFS (web) or −14 (social), no shot from outside the log.

## Wrap (W7)

The sub-workflow **wrap**: the wrap report, then the lessons. A source whose licence was hard to prove is a lesson for `gotchas/documentary-montage`.

## Sizes

- **Quick**: a short montage (under 60 s) to one track, no review.
- **Standard** (default): the log, the beat sheet gate, the review.
- **Full**: two edits of different shape at W1, review rounds.
