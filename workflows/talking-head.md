---
# The pitfalls (transcript quality first, no processing for its own sake, trims checked against the
# brief) are adapted from OpenMontage skills/pipelines/talking-head/executive-producer.md
# (AGPL-3.0); modified.
name: talking-head
summary: Edit recorded talking-head footage into a tight piece: cut the fillers and false starts, add titles and captions
inputs: [video]
outputs: ['video:16x9', 'video:9x16']
size: standard
layout: edit-room
part: [part, parts]
steps:
  - W0: Agree on the brief -> the brief in short
  - W2: Choose what stays -> the parts that stay, and what is cut and why
  - W3: Clean the voice -> the cleaned voice
  - W4: Join the parts -> the whole piece, then with titles and captions
  - W5: Review the piece -> what the reviewer found
  - W6: Deliver the piece -> the finished files
  - W7: Look back -> the report of the job and what it taught
gates: [brief, storyboard, version, final]
sub-workflows: [transcribe, pick-moments, captions, motion, review-rounds, platform-delivery, wrap]
capabilities:
  - speech.transcribe
  - video.edit
  - frames.contact
  - video.measure
  - captions.plan
  - video.captions
  - motion.render
  - deliver.platform
  - audio.clean
  - video.assemble
  - video.reframe
  - deliver.file
craft:
  - principles/editing-grammar
  - principles/pacing
  - techniques/word-highlight-captions
  - techniques/two-pass-loudness
  - techniques/voice-cleanup
checks: social-9x16
proven: 0 real runs
---

# Talking-head edit

The user recorded themselves (or a guest) speaking to camera. The edit keeps what they meant to say and removes the rest: false starts, repeated takes, long pauses, filler words. The result is one tight piece, with a title and captions.

Read [SKILL.md](../skills/my-creative-studio/SKILL.md) first. `mycs workflow show talking-head` prints this with its sub-workflows and names the capabilities this machine lacks.

## Brief (W0)

```sh
mycs run start --title "<title>" --size standard --workflow talking-head
mycs stage W0
```

Ask:

1. The recording(s) and their rights; which take is the good one when they recorded several.
2. The target length, or "as tight as it reads".
3. How tight: remove only false starts and long pauses (natural), or every filler and breath (jump-cut style).
4. Titles: name and role lower third, chapter cards; captions on or off; aspects (16:9 master, 9:16 cut).

Write the answers down as the brief, so the user sees what you understood:

```sh
mycs doc put brief brief --file work/brief.json --title Brief
```

## Pre-production (W2): the paper edit

`mycs stage W2`. Reading a long transcript takes a while: `mycs work start "Choosing what stays"`, then `mycs work end <work>`.

1. The sub-workflow **transcribe** on each recording. Its quality sets the edit: check the words where the speaker restarts.
2. Write the paper edit: the kept stretches in order, each with in and out on sentence bounds (sub-workflow **pick-moments**, the in and out rules), and what was cut and why (a false start, a repeat, a pause over 0.8 s, an off-topic aside the brief does not need). Never cut a part that the rest refers back to: check every cut against the brief before you drop it.
3. A contact sheet of the recording (`mycs run frames.contact --source <source_id> --count 8`) shows framing, light changes between takes and what sits in the lower third.

The parts of this job are the kept stretches, each with its in and out in the recording; the finished files go in `deliverables`:

```json
{
  "rows": [
    {
      "id": "part-1",
      "title": "What we got wrong",
      "in_s": 12.4,
      "out_s": 31.8,
      "hook": "Opens on the mistake, no greeting",
      "why": "The reason to go on watching"
    },
    {
      "id": "part-2",
      "title": "The fix",
      "in_s": 58.1,
      "out_s": 86.5,
      "why": "The one idea to keep"
    },
    {
      "id": "part-3",
      "title": "Try it tomorrow",
      "in_s": 101.2,
      "out_s": 110.4,
      "why": "The close; the aside before it is cut"
    }
  ],
  "deliverables": [
    {
      "id": "master",
      "title": "What we got wrong, 16:9",
      "length_s": 57
    },
    {
      "id": "master-9x16",
      "title": "What we got wrong, 9:16",
      "length_s": 57
    }
  ]
}
```

```sh
mycs doc put storyboard plan --file work/plan.json --title "Paper edit"
mycs gate open storyboard --title "Keep these <N> parts (<s> s of <total> s)?"
mycs wait
```

## Production and post (W3, W4)

The voice and single parts are W3 (`mycs stage W3`), the joined piece is W4 (`mycs stage W4`). `<name>` below is the id in `deliverables` (`master`).

- **One kept stretch** (a single take): `mycs run video.cut --source <source_id> --in <in_s> --out <out_s> --slot <part id>` makes a 9:16 part today, with the sub-workflow **captions** on it.
- **Sound**: clean the speaker's voice once, on the whole source (noise, hum, level; `mycs craft show techniques/voice-cleanup`). The cleaned track keeps the source's times, so each kept stretch takes its sound from it at the same in and out. Room echo stays: `audio.clean` removes noise, not echo.

```sh
mycs run audio.clean --source <source_id> --lufs -16 --slot voice
mycs show <voice_id> --part master --title "The cleaned voice"
```

- **Joining the kept stretches** into one piece: an edit list with the source's kept stretches in order as clips (`in` and `out` per stretch) at `level_db` −60, and per stretch the cleaned voice as a track at the same in and out, starting where its clip starts (`mycs craft show techniques/assemble-edit-list`). Render it with `mycs run video.assemble --list <list id> --deliverable <name>`. The list's size sets the aspect: the source's 16:9 for the master, 1080×1920 for a 9:16 piece. A 9:16 piece that must follow the speaker across the frame: `mycs run video.reframe --source <master version id> --deliverable <name>-9x16`.
- At a jump cut, hide it when the brief wants natural: a punch-in (scale the picture 110 to 120% for the next part) or a cutaway; leave it when the brief wants jump-cut style.
- Name and role lower third, chapter cards: the sub-workflow **motion**. While a lower third shows, captions go to `top` (sub-workflow **captions**).

## Review (W5)

The sub-workflow **review-rounds**. The reviewer reads the paper edit and watches the version: no cut mid-word or mid-breath, no meaning lost, no reference to something cut, jump cuts as the brief asked, captions match the words, lower thirds spelled right and off the captions, sound level steady across cuts.

## Delivery (W6)

9:16 through the sub-workflow **platform-delivery** (it sets the loudness; `techniques/two-pass-loudness`); the 16:9 master through `deliver.file --kind video` (same sub-workflow).

## Wrap (W7)

The sub-workflow **wrap**: the wrap report, then the lessons. Captions or a crop that covered the face are a lesson for `gotchas/talking-head`.

## Sizes

- **Quick**: one take, cuts of false starts only, captions, no review.
- **Standard** (default): the paper edit gate, titles, the review.
