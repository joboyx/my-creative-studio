---
name: music-video
summary: A music video or a teaser cut to a track: shots on the beat, sections that follow the song, lyrics when asked
inputs: [audio]
outputs: ['video:16x9', 'video:9x16']
size: full
layout: clock
part: [shot, shots]
steps:
  - W0: Agree on the brief -> the brief in short
  - W1: Choose the idea -> the ideas, each with its price, and a picture when there is one
  - W2: Plan the shots on the beat -> the shots in time with the song
  - W3: Make the shots -> each shot as soon as it is made
  - W4: Cut the shots to the track -> the whole video with the song
  - W5: Review the video -> what the reviewer found
  - W6: Deliver the video -> the finished files
  - W7: Look back -> the report of the job and what it taught
gates: [brief, concept-and-budget, storyboard, pilot-take, version, final]
sub-workflows: [transcribe, paid-takes, motion, captions, review-rounds, platform-delivery, wrap]
capabilities:
  - speech.transcribe
  - image.generate
  - video.generate
  - frames.contact
  - motion.preview
  - motion.render
  - captions.plan
  - video.captions
  - deliver.platform
  - audio.beats
  - music.generate
  - video.assemble
  - deliver.file
craft:
  - techniques/cut-on-beats
  - principles/editing-grammar
  - principles/shot-variety
  - principles/colour
  - techniques/image-to-video-chaining
proven: 0 real runs
---

# Music video or teaser

The track is the clock: every cut lands on a beat, every section of the song (intro, verse, chorus, bridge) gets its own visual idea, and the energy of the picture follows the music. A teaser is the same job at 15 to 30 s around the hook of the track.

Read [SKILL.md](../skills/my-creative-studio/SKILL.md) first. `mycs workflow show music-video` prints this with its sub-workflows and names the capabilities this machine lacks.

## Brief (W0)

```sh
mycs run start --title "<title>" --size full --workflow music-video
mycs stage W0
```

Ask:

1. The track (a file) and the rights to set picture to it; for a teaser, which part (the hook, a chorus).
2. The idea: performance, story, abstract, lyric video, or a mix; the mood and references (described).
3. Length and aspects (a full video 16:9; a teaser 9:16 for feeds).
4. Lyrics on screen or not; the lyric text, word for word.

No track yet: `music.generate` makes an instrumental (no vocals, no lyrics) after the user's pass at `concept-and-budget`; a song with a singer, the user brings.

```sh
mycs run music.generate --model <model id> --prompt "<genre, mood, tempo, instruments>" --seconds <s> --slot track
```

Write the answers down as the brief, so the user sees what you understood:

```sh
mycs doc put brief brief --file work/brief.json --title Brief
```

## Concept (W1)

Three concepts (full): the idea per song section, one style frame each, the cost (sub-workflow **paid-takes**). Plan the shot count from the tempo: at 120 BPM a bar lasts 2 s, so a 3 min song cut every 2 bars has about 45 shots. Generated shots are the cost driver: reuse a shot across the song (a chorus look that returns) and hold longer shots in the verses.

```sh
mycs stage W1
mycs doc put concepts concepts --file work/concepts.json --title Concepts
```

Show a style frame when there is one: `mycs show <style frame id> --title "<concept>: the look"`. A free job has one only when the user brought a picture or you drew it in code; else the words carry the look.

## Pre-production (W2): the beat map and the storyboard

1. **Beat map**: the tempo, the beats and the downbeats from the track, then the section times by ear. A failed `steady` check means the tempo drifts (a live band, a rubato intro): cut on the measured beats, not on a computed grid. Read `mycs craft show techniques/cut-on-beats` for where to cut.

```sh
mycs stage W2
mycs run audio.beats --source <track_id>
```

2. **Lyrics**: the sub-workflow **transcribe** on the track gives rough word times for sung words; check every word against the user's lyric text, which wins.
3. **Storyboard** on the beat map: one row per shot with its in and out on a beat, the section, the shot, the move. Cut on downbeats in the chorus, every 2 or 4 bars in the verses; a hold across a bar line marks a change.

The parts of this job are the shots, each with its place on the track; the finished files go in `deliverables`. A teaser with shots of its own is a second file: its rows then name it (`"deliverable": "teaser"`), and the rows of the video name the video.

```json
{
  "rows": [
    {
      "id": "shot-1",
      "title": "The empty pool",
      "in_s": 0,
      "out_s": 8,
      "hook": "Still water on the first note",
      "why": "Intro: one held shot",
      "deliverable": "video"
    },
    {
      "id": "shot-2",
      "title": "The dive",
      "in_s": 8,
      "out_s": 10,
      "why": "The first downbeat of the chorus",
      "deliverable": "video"
    },
    {
      "id": "teaser-1",
      "title": "The dive, close",
      "in_s": 0,
      "out_s": 2,
      "hook": "The splash, first frame",
      "why": "Teaser: opens on the strongest shot",
      "deliverable": "teaser"
    },
    {
      "id": "teaser-2",
      "title": "The title",
      "in_s": 2,
      "out_s": 6,
      "why": "Teaser: the name of the song",
      "deliverable": "teaser"
    }
  ],
  "deliverables": [
    {
      "id": "video",
      "title": "Low Tide, the video",
      "length_s": 10
    },
    {
      "id": "teaser",
      "title": "Low Tide, the teaser",
      "length_s": 6
    }
  ]
}
```

```sh
mycs doc put storyboard plan --file work/plan.json --title "Beat storyboard"
mycs gate open storyboard --title "Shoot <N> shots on this beat map for about $<cost>?"
mycs wait
```

## Production (W3)

`mycs stage W3`. The row id is the `--slot` of the shot's takes. The sub-workflow **paid-takes**: keyframes, then motion; ask the model for the shot length the beat map gives (round up and trim later, never stretch). The pilot is one chorus shot. Lyric and title cards: the sub-workflow **motion**, timed to the beat map.

## Post (W4)

`mycs stage W4`. Place the shots on the track at the beat times with an edit list: each clip's length runs from its beat to the next cut's beat, hard cuts on the beat, and the track as the one sound track at 0 dB with the clips' own sound at `level_db` −60 (`mycs craft show techniques/assemble-edit-list`). Render it with `mycs run video.assemble --list <list id> --deliverable <name>`. Shots with motion drawn in code stay a Remotion composition (`mycs craft show techniques/remotion`), rendered with `motion.render` and then placed as a clip. Lyrics as captions: the sub-workflow **captions** with the checked lyric transcript, at the position the shots leave free.

## Review (W5)

The sub-workflow **review-rounds**. The reviewer checks: cuts on the beat (within 1 frame), each section with its own look, energy rising into the chorus, no shot repeated by accident, lyrics word for word and in time, one colour treatment.

## Delivery (W6)

Teaser 9:16 through the sub-workflow **platform-delivery**; the 16:9 video through `deliver.file --kind video` (sub-workflow **platform-delivery**). Check: length matches the track, the audio is the track untouched (loudness as mastered, no re-normalising of a music master for the web file).

## Wrap (W7)

The sub-workflow **wrap**: the wrap report, then the lessons. A cut that drifted off the beat is a lesson for `gotchas/music-video`.

## Sizes

- **Standard**: a teaser of one section, one concept.
- **Full** (default): the whole track, three concepts, review rounds.
