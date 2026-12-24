---
# The rules on source audio quality and standalone clips are adapted from OpenMontage
# skills/pipelines/podcast-repurpose/executive-producer.md (AGPL-3.0); modified.
name: voiceover-podcast
summary: An audio piece (a narrated voiceover from a script, or an edited podcast episode) timed, cleaned and levelled to spec
inputs: [text]
outputs: [audio]
size: standard
layout: clock
part: [section, sections]
steps:
  - W0: Agree on the brief -> the brief, with the length and the loudness
  - W1: Choose the voice -> the voice samples to compare, and the price
  - W2: Write or cut the script -> the script, then its sections in time
  - W3: Record or clean the voices -> each voice as soon as it is recorded or cleaned
  - W4: Mix the piece -> the whole piece with its music
  - W5: Review the piece -> what the reviewer heard
  - W6: Deliver the piece -> the finished file
  - W7: Look back -> the report of the job and what it taught
gates: [brief, concept-and-budget, storyboard, version, final]
sub-workflows: [voiceover, paid-takes, transcribe, pick-moments, review-rounds, wrap]
capabilities:
  - speech.generate
  - speech.transcribe
  - speech.design
  - music.generate
  - audio.clean
  - audio.mix
  - deliver.file
craft:
  - principles/sound-design
  - principles/pacing
  - techniques/two-pass-loudness
  - techniques/voice-cleanup
  - techniques/mixing-and-ducking
  - techniques/delivery-files
proven: 0 real runs
---

# Voiceover or podcast

Audio only, two modes:

- **Voiceover**: a script becomes a narrated track (an ad read, an audio guide, a narration for someone else's edit) with a generated voice.
- **Podcast**: the user's recording becomes a clean episode: trims, levelled voices, intro and outro.

Read [SKILL.md](../skills/my-creative-studio/SKILL.md) first. `mycs workflow show voiceover-podcast` prints this with its sub-workflows and names the capabilities this machine lacks.

## Brief (W0)

```sh
mycs run start --title "<title>" --size standard --workflow voiceover-podcast
mycs stage W0
```

Ask:

1. Voiceover: the script or its facts, the voice (gender, age range, accent, tone), the length to fit, the use (an ad, a guide, narration under a video). Podcast: the recording(s) per speaker and their rights, the show's intro and outro, the target length.
2. The spec: loudness target (−16 LUFS for podcasts and the web, −23 LUFS for broadcast), file format (WAV for a master, MP3 for publishing).
3. Music: none, a bed the user owns, or a generated instrumental bed (`music.generate`, paid).

Write the answers down as the brief, so the user sees what you understood:

```sh
mycs doc put brief brief --file work/brief.json --title Brief
```

## Concept (W1, voiceover)

Two or three voice samples of the same line, one per candidate voice (sub-workflow **paid-takes**, W1 part, then the **voiceover** voice step); the user picks at `concept-and-budget` with the cost of the full script. When no stock voice fits the brief, the **voiceover** sub-workflow designs one (`speech.design`). A generated bed is one more line of the cost: the length of the piece at the model's price (`mycs models music.generate --json`).

```sh
mycs stage W1
mycs doc put concepts concepts --file work/concepts.json --title Voices
mycs show <sample_id> --title "Voice 1: calm, low"
```

A podcast of the user's own recording, or a piece with no paid part, has no W1.

## Pre-production (W2)

- **Voiceover**: the script on the clock, one row per line with its seconds (sub-workflow **voiceover**, script part). When the voice goes under a video, the video's cut times set the seconds.
- **Podcast**: the sub-workflow **transcribe** on each speaker's track; the paper edit with the sub-workflow **pick-moments** (sentence bounds): what is kept, what is cut (false starts, long tangents the brief drops, pauses over 1.5 s), and the chapter marks.

The parts of this job are the sections: a short paragraph of the script, or a kept stretch of the recording. Write one row per section with its place in the finished piece in seconds, and the piece itself in `deliverables`:

```json
{
  "rows": [
    {
      "id": "section-1",
      "title": "The door that sticks",
      "in_s": 0,
      "out_s": 18,
      "hook": "A creak, then the question",
      "why": "Opens on a sound the listener knows"
    },
    {
      "id": "section-2",
      "title": "What wood does in rain",
      "in_s": 18,
      "out_s": 47,
      "why": "The answer, in one picture"
    },
    {
      "id": "section-3",
      "title": "Three strokes of a plane",
      "in_s": 47,
      "out_s": 70,
      "why": "What to do about it"
    }
  ],
  "deliverables": [
    {
      "id": "episode",
      "title": "Why doors stick",
      "length_s": 70
    }
  ]
}
```

```sh
mycs stage W2
mycs doc put script script --file work/script.md --title Script
mycs doc put storyboard plan --file work/plan.json --title "Sections"
mycs gate open storyboard --title "Record this script (<s> s)?"
mycs wait
```

## Production (W3)

`mycs stage W3`. The row id is the `--slot` of a recorded section, so the page plays each section as it comes. A cleaned recording holds every section, so show it under the finished piece: `mycs show <clean_id> --part <deliverable> --title "The cleaned voice"`. Slow work by hand gets a line on the page: `mycs work start "Cutting the pauses" --part section-2`, then `mycs work end <work>`.

- **Voiceover**: the sub-workflow **voiceover**, one take per section, each proved by its transcript. Make the version from the takes in order: `mycs version add <deliverable> --asset <take_id>` when the piece is one take.
- **Podcast**: clean each speaker's recording first (noise, hum, level; `mycs craft show techniques/voice-cleanup`). The cuts of the paper edit are `from` and `to` of the tracks in the mix spec (W4).
- **Music**: a bed the user owns comes in with `mycs asset add`; a generated one, after the user's pass at `concept-and-budget`:

```sh
mycs run audio.clean --source <recording_id> --lufs -16 --slot <speaker>
mycs run music.generate --model <model id> --prompt "<genre, mood, tempo, instruments>" --seconds <s> --slot bed
```

## Post (W4)

`mycs stage W4`. `<deliverable>` is the id in `deliverables` (`episode`). One mix spec joins the takes or cuts, levels the voices, ducks the bed under speech and brings the whole to the spec's loudness (format and defaults: `mycs craft show techniques/mixing-and-ducking`). Write it to `work/mix.json`: one `voice` track per take or kept stretch (`at` on the timeline, `from` and `to` in the source), the bed as a `music` track (`loop` when it is shorter than the piece), stings as `sfx`, and `lufs` from the brief. Then mix and make the version:

```sh
mycs run audio.mix --spec work/mix.json --slot mix
mycs version add <deliverable> --asset <mix_id>
```

The mix records its measured checks: `loudness` to the spec, `true_peak` at −1 dBTP or under, `clipping`, `duration`, `ducking` (the bed's dip under speech, within 2 dB of `depth_db`) and `silence` (no dead air). A failed check names the value: fix the spec (a gain, a gap, the length) and mix again. Rules the spec cannot check: voices at the same level within 1 LU (each track is levelled to one loudness first; move one by `gain_db`), music 15 to 20 dB under the voice.

## Review (W5)

The sub-workflow **review-rounds**: notes pin to a time. The reviewer listens through and checks: every word of the script said (the transcripts prove it), no clipped words at cuts, no breath or click left at a cut, the pace the brief asked, names said right, the length within 5% of the target.

## Delivery (W6)

`mycs stage W6`. Deliver each approved version with `mycs run deliver.file --kind audio --source <version id> --deliverable <deliverable>` (`mycs craft show techniques/delivery-files`), then the rights log (`mycs run deliver.file --kind rights --deliverable rights-log`) and `mycs end`. `audio.mix` writes a 48 kHz stereo WAV master and has measured its loudness, true peak and dead air. Check per file: silence under 1 s at head and tail, chapter marks when asked.

## Wrap (W7)

The sub-workflow **wrap**: the wrap report, then the lessons. A voice or mix the user sent back is a lesson for `gotchas/voiceover-podcast`.

## Sizes

- **Quick**: a podcast trim, no review. A quick run makes no paid call, so a generated voice needs standard.
- **Standard** (default): voice samples, script gate, the review.
