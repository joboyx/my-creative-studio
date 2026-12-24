---
# The selection craft in sub/pick-moments.md is adapted from OpenMontage
# skills/pipelines/clip-factory/script-director.md and scene-director.md (AGPL-3.0); modified.
name: clips
summary: Cut a long talk or film into short vertical clips with word-highlight captions, one delivered file per clip for its platforms
inputs: [video]
outputs: ['video:9x16']
size: standard
layout: batch
part: [clip, clips]
steps:
  - W0: Agree on the brief -> the brief, with your platforms and the length
  - W2: Choose the moments -> the scored moments, then the clip plan
  - W3: Cut and caption the clips -> each clip as soon as it is cut, then with its captions
  - W4: Check the clips side by side -> the whole set with its captions
  - W5: Review the clips -> what the reviewer found in each clip
  - W6: Deliver the clips -> the finished file of each clip
  - W7: Look back -> the report of the job and what it taught
gates: [brief, storyboard, pilot-take, version, final]
sub-workflows: [transcribe, pick-moments, captions, review-rounds, platform-delivery, wrap]
capabilities:
  - speech.transcribe
  - frames.contact
  - video.edit
  - video.measure
  - captions.plan
  - video.captions
  - audio.mix
  - deliver.platform
craft:
  - principles/story-and-hooks
  - techniques/reframe-9x16
  - techniques/contact-sheet-review
  - techniques/word-highlight-captions
checks: social-9x16
proven: 0 real runs
---

# Clips from a long video

Turn one long video with speech (a talk, an interview, a lecture, a film) into short 9:16 clips with burned-in captions, one file per clip for all the chosen platforms (`deliver/reels+shorts+tiktok/<clip>.mp4`). Local tools only: the run costs $0.

Read [SKILL.md](../skills/my-creative-studio/SKILL.md) first: it holds the rules, the output contract and the refusal codes. `mycs workflow show clips` prints this file with its sub-workflows; the steps below name each one where it starts (the files are in [sub/](sub/)). Every command runs in the project folder. Replace each `<…>` with the value that a command printed or the user said; never make up an id.

## Craft notes for this job

Read each note when its step starts (`mycs craft show <note>`). The Craft section at the end of this file and the sub-workflows hold the rules of this job; the notes hold the general craft behind them, plus the lessons the user and this project added.

| Step                   | Read                                                                                                                     |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 1. Start (W0)          | `mycs craft show W0`                                                                                                     |
| 2. Transcript and plan | `mycs craft show W2`, then `principles/story-and-hooks` (standalone test, hooks)                                         |
| 3. Pilot clip          | `mycs craft show W3`, `techniques/reframe-9x16`, `techniques/contact-sheet-review`, `techniques/word-highlight-captions` |
| 4. The other clips     | `mycs craft show W4`                                                                                                     |
| 5. Review              | `mycs craft show W5`: give the reviewer its "independent reviewer" part as the brief                                     |
| 6. Deliver             | `mycs craft show W6`, `techniques/two-pass-loudness` (what a `loudness` fail means)                                      |

## Steps

This workflow makes no paid call, so it is a free job at the default $0 budget: no gate asks, and you go from the brief to the delivery without an approval. Open every gate anyway: a gate that is `auto` prints `"waiting":false` and you go on, with no `mycs wait`. A gate asks the user only when they set it so, or when their settings give each run a budget (then the default preset, `checkpoints`, asks at `storyboard`, the plan, and at `final`).

### 1. Start (W0, brief)

```sh
mycs init <project-dir>
cd <project-dir>
mycs run start --title "<title>" --size standard --workflow clips
mycs stage W0
```

- Do not ask the user for a budget.
- Start the page in the background now (see SKILL.md, step 3) and give the user the URL.

Ask the user in one message, and only for what they have not said yet:

1. The video file, and its rights: the licence (such as `public-domain`, `CC-BY-4.0` or `own`) and where it comes from (a URL or a short text).
2. The platforms: `reels`, `shorts`, `tiktok` (one or more).
3. How many clips, and the length range in seconds (default: 3 clips of 20 to 45 s).
4. Moments that must be in a clip, and moments that must not.

Put the video in `sources/`, bring it in, and write the brief:

```sh
mycs asset add sources/<file> --licence <licence> --source "<url or text>"
mycs doc put brief brief --file work/brief.json --title Brief
mycs gate open brief --title "Is this brief right?"
```

`work/brief.json` holds at least `{"goal": "...", "platform": "reels, shorts", "platforms": ["reels", "shorts"], "length": "20-45 s", "rights": "...", "workflow": "clips"}`; add `must_keep` and `must_avoid` when the user named moments. Each is one string, not a list: put several moments in one sentence, such as `"must_keep": "the bridge story at 12:40; the closing line"`. `platforms` lists the `deliver.platform` presets the user picked: with the plan rows that pass the plan gate, it is the promise the page holds against the delivered files. Save the `asset_id` that `asset add` printed: it is `<source_id>`.

### 2. Transcript and plan (W2, pre-production)

This workflow generates nothing and makes no paid call, so it skips W1 (concept) and its `concept-and-budget` gate. Do not run `mycs promise lock`.

```sh
mycs stage W2
```

1. Run the sub-workflow **transcribe** ([sub/transcribe.md](sub/transcribe.md)) on `<source_id>`: it gives `<transcript_id>`.
2. Make a contact sheet: `mycs run frames.contact --source <source_id> --count 6`. It shows where the speaker sits in the frame, so you can set `crop_x` (see Craft), and what sits in the lower third (a lower-third title, a lectern), so you can place the captions (sub-workflow **captions**).
3. Pick the moments with the sub-workflow **pick-moments** ([sub/pick-moments.md](sub/pick-moments.md)): rank, standalone test, hook, in and out points on sentence bounds.

Write the plan as a `storyboard` block. Each part of this job is a clip and each clip is a finished file, so the plan has one row per clip, in story order, and no `deliverables`. Give every row its times, its `hook` and its `why`:

```json
{
  "rows": [
    {
      "id": "clip-1",
      "title": "Why the bridge fell",
      "in_s": 312.4,
      "out_s": 341.9,
      "hook": "Opens on the claim: the bridge did not fall from the weight.",
      "why": "Standalone story with a clear payoff at the end; the strongest claim of the talk.",
      "crop_x": 0.42
    }
  ]
}
```

Row ids are lowercase letters, digits and `-` (`clip-1`, `clip-2`): each id is also the slot of the clip and the name of its deliverable. `out_s` must be greater than `in_s`. `crop_x` is the centre of the vertical crop as a fraction of the source width (0 left, 1 right); leave it out for the centre.

```sh
mycs doc put storyboard plan --file work/plan.json --title "Clip plan"
mycs gate open storyboard --title "Cut these <N> clips?" --detail "<one line per clip: id, title, length in s>"
mycs wait
```

When the gate waits, handle the answer as SKILL.md says. On `notes`: change the rows, `doc put` the plan again with the same id (`plan`), and open the gate again. Never cut before the gate passes: while it waits, `mycs stage W3` and `video.cut` are exit 3 `gate_open`. You may still run `frames.contact` and `speech.transcribe` (they only inform) to answer the user's notes.

When you must change a row after the gate passed (a check forces new in and out points), keep the change small: same moment, same id. `doc put` the plan again, and write the change and its reason to the feed: `mycs say "<row id> now starts at <s>" --why "<the check and its value>"`. The user sees it in the feed on the page. A different moment needs the gate again.

### 3. Pilot clip (W3, production)

Make the first row end to end before the others: it shows the crop and the captions on one clip before you spend time on all of them.

```sh
mycs stage W3
mycs run video.cut --source <source_id> --in <in_s> --out <out_s> --crop-x <crop_x> --slot <row id>
mycs run frames.contact --source <clip_id> --count 3
```

- Leave out `--crop-x` when the row has no `crop_x` (the crop is then centred).
- `video.cut` records the checks `duration`, `size`, `black_frames`, `no_bars` and `audio`. Save its `asset_id` (`<clip_id>`). It crops inside any black bands of the source (a letterboxed or windowboxed video), so the clip has none; `no_bars` fails only when a band is left.
- Show the cut before you caption it, so the user can object to the moment or the crop early: `mycs show <clip_id> --part <row id> --title "First cut, no captions yet"`.
- Open the contact sheet. Is the speaker's face inside the frame, and is nothing important cut off at the sides? Record what you saw:

```sh
mycs check record --asset <clip_id> --kind looked --name framing --verdict pass --note "<what you looked at and found>"
```

Use `--verdict fail` when the crop is wrong, then cut again with a new `--crop-x` (a new take of the same slot), and reject the bad take: `mycs asset status <clip_id> reject`. When you cannot read images, record `--verdict not_run --note "cannot view images"`; delivery is then blocked until the user accepts it (SKILL.md, step 12).

Then caption it with the sub-workflow **captions** ([sub/captions.md](sub/captions.md)), with `<row id>` as the deliverable. Pick the position from the contact sheet:

- `bottom` (the default) when the lower third of the frame is free.
- `top` when the lower third holds a lower-third title or name bug, a lectern or desk microphone, hands at work, subtitles burned into the source, or the speaker's face (a tight or low framing).
- `middle`, or a number from 0 to 1, for the calm band of a frame that is busy at the top and the bottom.

```sh
mycs run captions.make --clip <clip_id> --transcript <transcript_id> --position <position>
mycs run captions.burn --clip <clip_id> --plan <plan_id> --deliverable <row id>
mycs gate open pilot-take --title "Pilot clip <row id>: crop and captions OK for all clips?" --asset <version_id>
mycs wait
```

A source with no speech has no transcript words: skip the captions, and make the version from the clip itself: `mycs version add <row id> --asset <clip_id>`.

### 4. The other clips (W3 and W4)

For each other row, run the same commands as the pilot: `video.cut`, `frames.contact`, the `framing` check, then the sub-workflow **captions**. Use the crop and caption position that passed the pilot; give a clip its own position only when its framing differs, and say why in the feed. The rows do not depend on each other: run them side by side with one `mycs batch` file, one job per row (`{N}` is the `asset_id` of step N of the same job):

```sh
mycs batch work/clips-2-to-5.json
```

```json
{
  "jobs": [
    {
      "id": "clip-2",
      "steps": [
        [
          "run",
          "video.cut",
          "--source",
          "<source_id>",
          "--in",
          "<in_s>",
          "--out",
          "<out_s>",
          "--crop-x",
          "<crop_x>",
          "--slot",
          "clip-2"
        ],
        ["run", "frames.contact", "--source", "{1}"],
        ["run", "captions.make", "--clip", "{1}", "--transcript", "<transcript_id>"],
        ["run", "captions.burn", "--clip", "{1}", "--plan", "{3}", "--deliverable", "clip-2"]
      ]
    }
  ]
}
```

It prints the jobs in file order with each step's result; look at each contact sheet and record the `framing` checks after it. Then:

```sh
mycs stage W4
mycs show --text "<which clips are captioned, and what differs between them>" --title "The whole set"
mycs gate open version --title "All <N> clips are captioned" --detail "<one line per clip: id and version path>"
mycs wait
```

Optional, to measure a clip: `mycs run video.probe --source <version_id>`. Its checks sit on the report and only inform; a `loudness` fail there is normal, because `deliver.platform` sets the loudness.

### 5. Review and the final gate (W5)

Run the sub-workflow **review-rounds** ([sub/review-rounds.md](sub/review-rounds.md)). The reviewer checks, per clip: the clip makes sense alone, the hook lands in the first 3 s, it ends on the payoff, the captions match the speech, are readable and cover no face or graphic, the crop keeps the speaker. For a note in a round:

- A note on the start or the end ("start on the claim", "it ends too early") moves `in_s` or `out_s` to another sentence bound: cut again with `video.cut --slot <row id>`, reject the old take, caption the new clip.
- A note on the framing changes `--crop-x`.
- A note that the captions cover something moves them: `captions.burn` again with `--position` (sub-workflow **captions**).
- Keep the plan row id; `doc put` the plan again when in or out points move, and write the change to the feed (`mycs say`).

### 6. Deliver and end (W6)

Run the sub-workflow **platform-delivery** ([sub/platform-delivery.md](sub/platform-delivery.md)): `deliver.platform` once per clip, with all the chosen platforms in one `--platform` (`tiktok,reels,shorts`), then `mycs end`. Delivery copies the clip when it meets the spec and encodes only what is off spec. Deliver per platform only when the specs conflict; do not ask the user about a copy per platform.

### 7. Wrap (W7)

Run the sub-workflow **wrap** ([sub/wrap.md](sub/wrap.md)): show the wrap report, then write the lessons. A clip that needed a second cut for its hook or crop is a lesson for `gotchas/clips`.

## Craft

- **The batch** uses one crop logic and one caption style and position (the pilot's) for every clip.
- **Heavy steps run on the GPU** (SKILL.md, section 3, step 6). Transcribe the whole source once (step 2) and never transcribe a clip again: `captions.make --transcript <transcript_id>` takes the clip's words from the source transcript.
- **A window of an online source.** When you fetch only the clip windows with yt-dlp, do not pass `--force-keyframes-at-cuts`: it encodes the window again on the CPU. Fetch each window with stream copy and a few seconds of margin, bring it in with `mycs asset add`, and let `video.cut` trim it exactly (it encodes with the hardware encoder). The window starts later than the source, so give `captions.make` the clip's place in the full source: `mycs run captions.make --clip <clip_id> --transcript <transcript_id> --in <source_in_s> --out <source_out_s>`, in seconds of the full source. Add `--in` and `--out` to the pilot's `captions.make` (step 3) and to each `captions.make` job of the batch (step 4) too: without them, `captions.make` takes the times that `video.cut` recorded, which count from the start of the window, and the captions get words from another part of the source.
- **Crop.** The clip is the largest 9:16 window of the source's picture (inside any black bands), centred at `crop_x`. For a speaker left of centre, `crop_x` is about the x of the face divided by the frame width (for example 0.35).
- A wide shot with two speakers or slides does not fit in 9:16. Tell the user, and propose to drop the moment or to centre on the one who speaks.
- A source with black bars around the picture (letterbox, pillarbox or windowbox) needs nothing from you: `video.cut` finds the picture inside the bars, crops to it, records the box in its settings, and its `no_bars` check fails if a bar is left. A small picture inside wide bars gets soft when it is scaled up to 1080×1920; say so in the plan row.
- **Cuts inside a clip, or a muted word.** `video.cut` keeps one stretch with its own sound. When a clip joins several parts of the source (a motion composition that skips a pause) or mutes a swear, bake its sound before the render: `mycs run audio.mix --spec work/<row id>-sound.json`, with the parts as `segments` and the words as `mutes` (`mycs craft show techniques/mixing-and-ducking`, "Baked clip sound"). Its `edges` and `mutes` checks must pass. Play the WAV at volume 1; never fade or mute with a per-frame `<Audio volume>`, which steps and starts late.
