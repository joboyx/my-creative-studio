---
# The scope checks (dub mode per language, glossary, language expansion, lip-sync only where the
# shot allows it) are adapted from OpenMontage
# skills/pipelines/localization-dub/executive-producer.md (AGPL-3.0); modified.
name: dubbing
summary: Localise a video into other languages, as translated captions, a dubbed voice, or a dub with lip-sync
inputs: [video]
outputs: [video, audio]
size: standard
layout: batch
part: [language version, language versions]
steps:
  - W0: Agree on the brief -> the brief, with the languages and what stays as it is
  - W1: Choose the voices -> the voice of each language and its price
  - W2: Translate the words -> the translated script of each language
  - W3: Make each language -> each language as soon as you can hear or read it
  - W4: Put the languages on the picture -> the video in each language
  - W5: Review each language -> what the reviewer found per language
  - W6: Deliver the languages -> the finished file of each language
  - W7: Look back -> the report of the job and what it taught
gates: [brief, concept-and-budget, storyboard, version, final]
sub-workflows: [transcribe, voiceover, paid-takes, captions, review-rounds, platform-delivery, wrap]
capabilities:
  - speech.transcribe
  - speech.generate
  - frames.contact
  - captions.plan
  - video.captions
  - deliver.platform
  - speech.dub
  - audio.separate
  - audio.mix
  - video.lipsync
  - video.assemble
  - deliver.file
craft:
  - principles/pacing
  - principles/sound-design
  - techniques/word-highlight-captions
  - techniques/stems
  - techniques/mixing-and-ducking
  - techniques/assemble-edit-list
  - techniques/delivery-files
proven: 0 real runs
---

# Dubbing and localisation

One source video, several languages. Per language the user picks a mode: **captions** (translated subtitles burned in), **dub** (a new voice in the target language over the original music and effects), or **dub with lip-sync**. One deliverable per language and output, named with the language code (`es-mx-reels`).

Read [SKILL.md](../skills/my-creative-studio/SKILL.md) first. `mycs workflow show dubbing` prints this with its sub-workflows and names the capabilities this machine lacks.

## Brief (W0)

```sh
mycs run start --title "<title>" --size standard --workflow dubbing
mycs stage W0
```

Ask:

1. The source video, its rights, and the right to translate and re-voice it (a dub of someone else's voice needs their consent; a cloned voice needs the speaker's written yes).
2. The target languages as locale codes (`es-MX`, not "Spanish"), and the mode per language.
3. The glossary: names, brands, product terms and legal lines that stay as they are or have a fixed translation.
4. The outputs: the same aspect as the source, or platform cuts too (then the `variants` workflow after this one).

Write the answers down as the brief, so the user sees what you understood:

```sh
mycs doc put brief brief --file work/brief.json --title Brief
```

## Concept and budget (W1)

A dub is paid speech: price it with the sub-workflow **paid-takes** (W1 part). Per language: the words of the translation times the voice model's price, plus one retake for every fifth line. A one-call dub (`speech.dub`, below) is priced per started minute of the source instead (`mycs models speech.dub --json`). Lip-sync, when the user asks for it, is priced per second of the shots it covers. Ask at `concept-and-budget` with the total per language.

```sh
mycs stage W1
mycs doc put concepts concepts --file work/concepts.json --title "Voices and price"
mycs show <voice sample id> --part es-mx --title "The Spanish voice"
```

Captions mode alone buys nothing: skip W1.

## Pre-production (W2): the translation script

`mycs stage W2`. Translating by hand takes a while: `mycs work start "Translating to Spanish" --part es-mx`, then `mycs work end <work>`.

1. Run the sub-workflow **transcribe** on the source. Check names and numbers in the transcript first: every later language inherits its errors.
2. Translate per segment, keeping the segment times. Write it as a script table (`work/script-<locale>.md`: segment id, start, end, source line, translated line) and `mycs doc put script script-<locale> --file work/script-<locale>.md --title "Script <locale>"`.
3. Fit the time: many languages run 15 to 30% longer than English. Each translated line must be speakable inside its segment at the voice's pace (sub-workflow **voiceover**, words per minute). Shorten the wording; never speed the voice above 1.1×. Mark each line that does not fit and fix it before the gate.
4. Protect the glossary: every glossary term appears as the glossary says in every language.
5. Lip-sync only on shots that allow it: a face to the camera, the mouth clear, not too small. List those shots by time in the plan; the rest stay plain dub.

The parts of this job are the language versions, and each is a finished file: one row per language and output, no `deliverables`. The whole source is dubbed, so a row needs no times:

```json
{
  "rows": [
    {
      "id": "es-mx",
      "title": "Spanish (Mexico), dubbed voice",
      "why": "The largest audience; the voice stays warm"
    },
    {
      "id": "fr-fr",
      "title": "French, captions",
      "why": "Watched muted; captions are enough"
    }
  ]
}
```

```sh
mycs doc put storyboard plan --file work/plan.json --title "Language versions"
mycs gate open storyboard --title "Approve the <N> translations?" --detail "<per language: mode, lines, lines shortened to fit>"
mycs wait
```

## Production (W3)

`mycs stage W3`. Let the user hear or see each language as soon as it exists: `mycs show <dub_id> --part es-mx --title "The Spanish voice, before the picture"`. The row id is the `--deliverable` of the language's versions and deliveries.

- **Captions mode** runs today. Write the translation as a transcript file in the format of `speech.transcribe` (`language`, `duration_s`, `segments` with the source times and `words` spread evenly over each segment, `prob` 1), save it in `sources/`, bring it in with `mycs asset add sources/<locale>.json --licence own --source "translation of <source>"`, then the sub-workflow **captions** with it as `--transcript`. The highlight then moves at an even pace, not with the speech: tell the user.
- **Dub mode, line by line** (full control of wording, voice and timing): the sub-workflow **voiceover** per line in the target language (`speech.generate`, one voice per speaker kept for every language), then its transcript proves each line. Take the voice out of the original mix: the `accompaniment` stem holds the music and effects without the speech (`mycs craft show techniques/stems`). Then one mix spec per language: each dubbed line a `voice` track at its segment start, the accompaniment a `music` track from 0 with `"duck": {"depth_db": 0}` and a `gain_db` that keeps it as loud against the voice as in the source (compare by ear; start near −10).

```sh
mycs run audio.separate --source <source_id> --stem accompaniment --slot background
mycs run audio.mix --spec work/mix-<locale>.json --slot dub-<locale>
```

- **Dub mode, one call** (fastest; less control): the provider transcribes, translates and re-voices the whole source, keeping the background. Check its transcript against the glossary and the approved translation; a line it got wrong goes back to the line-by-line route.

```sh
mycs run speech.dub --model <model id> --source <source_id> --language <code> --slot dub-<locale>
```

- Either way the dub is an audio track: enter W4 (`mycs stage W4`) and put it on the picture with an edit list (`mycs craft show techniques/assemble-edit-list`): the source video as the clip (lip-synced shots as their own clips at their times) at `level_db` −60, and the dub as the one track from 0 s, rendered with `mycs run video.assemble --list <list id> --deliverable <row id>`.
- **Lip-sync**: a paid take per shot with one face in frame (sub-workflow **paid-takes**; read `mycs craft show techniques/avatar-lipsync`): `mycs run video.lipsync --model <model id> --video <shot asset> --audio <dubbed line asset> --slot es-mx-line-1`. Its `av_sync` check measures the mouth against the new voice; shots with no face, or several, stay unsynced.
- Dubbed captions: the transcript of the dubbed voice gives true word times, so captions on a dub highlight with the speech.

## Review (W5)

Run the sub-workflow **review-rounds**, one reviewer pass per language. The reviewer gets the source script and the translation side by side and checks: meaning kept, glossary terms right, calls to action and legal lines complete, each line inside its segment (drift under 0.5 s), voice gender and tone matching the original speaker, captions readable. A reviewer that does not read the language records `not_run` for meaning and says so.

## Delivery (W6)

Per language: the sub-workflow **platform-delivery** for 9:16 platform files; any other aspect through `deliver.file --kind video`, and the subtitles of each language as a file with `--kind subtitles`, made with `subtitles.make` before the final gate (`mycs craft show techniques/delivery-files`). Check per file: the language code in the name, captions or voice in the right language, loudness within 1 LU of the source's, the length of the source.

## Wrap (W7)

The sub-workflow **wrap**: the wrap report, then the lessons. A language whose timing or voice needed a second pass is a lesson for `gotchas/dubbing`.

## Sizes

- **Quick**: captions mode only, one or two languages, no review; no paid voice.
- **Standard** (default): any mode, the translation gate, the independent review.
- **Full**: adds a voice concept round (two or three voice options per speaker as samples at W1).
