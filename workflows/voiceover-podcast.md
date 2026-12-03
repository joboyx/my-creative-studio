---
# The rules on source audio quality and standalone clips are adapted from OpenMontage
# skills/pipelines/podcast-repurpose/executive-producer.md (AGPL-3.0); modified.
name: voiceover-podcast
summary: An audio piece (a narrated voiceover from a script, or an edited podcast episode) timed, cleaned and levelled to spec
inputs: [text]
outputs: [audio]
size: standard
layout: clock
gates: [brief, concept-and-budget, storyboard, version, final]
sub-workflows: [voiceover, paid-takes, transcribe, pick-moments, review-rounds]
capabilities: [speech.generate, speech.transcribe, deliver.file]
needs: [audio.clean, audio.mix]
craft: [principles/sound-design, principles/pacing, techniques/two-pass-loudness]
proven: 0 real runs
---

# Voiceover or podcast

Audio only, two modes:

- **Voiceover**: a script becomes a narrated track (an ad read, an audio guide, a narration for someone else's edit) with a generated voice.
- **Podcast**: the user's recording becomes a clean episode: trims, levelled voices, intro and outro.

Read [SKILL.md](../SKILL.md) first. `mycs workflow show voiceover-podcast` prints this with its sub-workflows and names the capabilities this machine lacks.

## Brief (W0)

```sh
mycs run start --title "<title>" --size standard --workflow voiceover-podcast
mycs stage W0
```

Ask:

1. Voiceover: the script or its facts, the voice (gender, age range, accent, tone), the length to fit, the use (an ad, a guide, narration under a video). Podcast: the recording(s) per speaker and their rights, the show's intro and outro, the target length.
2. The spec: loudness target (−16 LUFS for podcasts and the web, −23 LUFS for broadcast), file format (WAV for a master, MP3 for publishing).
3. Music: none, or a bed the user owns.

## Concept (W1, voiceover)

Two or three voice samples of the same line, one per candidate voice (sub-workflow **paid-takes**, W1 part, then the **voiceover** voice step); the user picks at `concept-and-budget` with the cost of the full script.

## Pre-production (W2)

- **Voiceover**: the script on the clock, one row per line with its seconds (sub-workflow **voiceover**, script part). When the voice goes under a video, the video's cut times set the seconds.
- **Podcast**: the sub-workflow **transcribe** on each speaker's track; the paper edit with the sub-workflow **pick-moments** (sentence bounds): what is kept, what is cut (false starts, long tangents the brief drops, pauses over 1.5 s), and the chapter marks.

```sh
mycs doc put script script --file work/script.md --title Script
mycs gate open storyboard --title "Record this script (<s> s)?"
mycs wait
```

## Production (W3)

- **Voiceover**: the sub-workflow **voiceover**, one take per line, each proved by its transcript. Make the version from the takes in order: `mycs version add <deliverable> --asset <take_id>` when the piece is one take.
- **Podcast**: the cuts of the paper edit.

## Post (W4)

Joining takes or cuts, noise removal, the levelling of two voices and the music bed need capabilities `audio.clean` and `audio.mix`: no tool yet. Tell the user at the brief; deliver the takes and the paper edit, so the user can finish the mix in their own editor. Mixing rules for when the tool exists: voices at the same level within 1 LU, music 15 to 20 dB under the voice and ducked under speech, loudness to the spec with two-pass normalising and a true peak at −1 dBTP (`techniques/two-pass-loudness`).

## Review (W5)

The sub-workflow **review-rounds**: notes pin to a time. The reviewer listens through and checks: every word of the script said (the transcripts prove it), no clipped words at cuts, no breath or click left at a cut, the pace the brief asked, names said right, the length within 5% of the target.

## Delivery (W6)

Deliver each approved version with `mycs run deliver.file --kind audio --source <version id> --deliverable <name>` (`mycs craft show techniques/delivery-files`). Check per file: loudness and true peak to the spec, sample rate 48 kHz (44.1 kHz for music-led podcasts), silence under 1 s at head and tail, chapter marks when asked.

## Sizes

- **Quick**: a podcast trim, no review. A quick run makes no paid call, so a generated voice needs standard.
- **Standard** (default): voice samples, script gate, the review.
