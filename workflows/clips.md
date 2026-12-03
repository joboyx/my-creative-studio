---
# The selection craft (standalone test, reject list, batch rules) is adapted from OpenMontage
# skills/pipelines/clip-factory/script-director.md and scene-director.md, and the length targets
# from skills/creative/short-form.md (AGPL-3.0); modified.
name: clips
summary: Cut a long talk or film into short vertical clips with word-highlight captions, delivered per platform
inputs: [video]
outputs: ['video:9x16']
size: standard
layout: batch
gates: [brief, storyboard, pilot-take, version, final]
tools:
  [
    speech.transcribe,
    frames.contact,
    video.cut,
    video.probe,
    captions.make,
    captions.burn,
    deliver.platform,
  ]
checks: social-9x16
proven: 0 real runs
---

# Clips from a long video

Turn one long video with speech (a talk, an interview, a lecture, a film) into short 9:16 clips with burned-in captions, one file per clip and platform in `deliver/<platform>/`. Local tools only: the run costs $0.

Read [SKILL.md](../SKILL.md) first: it holds the rules, the output contract and the refusal codes. Here, every command runs in the project folder. Replace each `<…>` with the value that a command printed or the user said; never make up an id.

## Before you start

- `mycs doctor` shows `✓ ffmpeg`, `✓ ffprobe` and `✓ uv`. Without uv there is no transcript, and this workflow cannot run: give the user the fix line that `mycs doctor` prints.
- The first `speech.transcribe` downloads the speech model once (about 500 MB for `small`). Tell the user before you start it.
- `speech.transcribe` prints nothing until it ends; it takes about a tenth of the video's length on a laptop CPU (about 3 min for a 30 min talk). Give it a command timeout longer than that, or run it as a background command and wait for it to end: a tool that stops a command after 2 min stops the transcript too.

### Craft notes for this job

Read each note when its step starts (`mycs craft show <note>`, SKILL.md section 6). The Craft section at the end of this file holds the rules of this job; the notes hold the general craft behind them, plus the lessons the user and this project added.

| Step                   | Read                                                                                                                     |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 1. Start (W0)          | `mycs craft show W0`                                                                                                     |
| 2. Transcript and plan | `mycs craft show W2`, then `principles/story-and-hooks` (standalone test, hooks)                                         |
| 3. Pilot clip          | `mycs craft show W3`, `techniques/reframe-9x16`, `techniques/contact-sheet-review`, `techniques/word-highlight-captions` |
| 4. The other clips     | `mycs craft show W4`                                                                                                     |
| 5. Review              | `mycs craft show W5`: give the reviewer its "independent reviewer" part as the brief                                     |
| 6. Deliver             | `mycs craft show W6`, `techniques/two-pass-loudness` (what a `loudness` fail means)                                      |

## Steps

The gate modes come from the user's preset. With the default preset (`checkpoints`) the `storyboard` (plan) gate and the `final` gate ask the user; `brief`, `pilot-take` and `version` pass at once. Open every gate anyway: a gate that is `auto` prints `"waiting":false` and you go on.

### 1. Start (W0, brief)

```sh
mycs init <project-dir>
cd <project-dir>
mycs run start --title "<title>" --size standard --workflow clips
mycs stage W0
```

- `run start` exit 1 with `no budget` (normal: `mycs setup` writes no budget): ask the user for a budget ($0 is enough: this workflow makes no paid call), then relay it: `mycs run start --title "<title>" --size standard --workflow clips --budget <usd> --by user`.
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

`work/brief.json` holds at least `{"goal": "...", "platform": "reels, shorts", "platforms": ["reels", "shorts"], "length": "20-45 s", "rights": "...", "workflow": "clips"}`; add `must_keep` and `must_avoid` when the user named moments. `platforms` lists the `deliver.platform` presets the user picked: with the plan rows that pass the plan gate, it is the promise the page holds against the delivered files. Save the `asset_id` that `asset add` printed: it is `<source_id>`.

### 2. Transcript and plan (W2, pre-production)

This workflow generates nothing and makes no paid call, so it skips W1 (concept) and its `concept-and-budget` gate. Do not run `mycs promise lock`.

```sh
mycs stage W2
mycs run speech.transcribe --source <source_id> --language <code>
mycs run frames.contact --source <source_id> --count 6
```

- Leave out `--language` when you do not know the language. Save the `asset_id` of the transcript (`<transcript_id>`) and read the transcript file at the printed `path`. For a long transcript, print one segment a line: `jq -r '.segments[] | "\(.start)\t\(.end)\t\(.text)"' <path>`, and the word times: `jq -r '.segments[].words[] | "\(.start)\t\(.end)\t\(.word)"' <path>`.
- Open the contact sheet image (`path` of `frames.contact`): it shows where the speaker sits in the frame, so you can set `crop_x` (see Craft).

Pick the moments (see Craft), then write the plan as a `storyboard` block, one row per clip, in story order:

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

Handle the answer as SKILL.md says. On `notes`: change the rows, `doc put` the plan again with the same id (`plan`), and open the gate again. Never cut before this gate passes: while it waits, `mycs stage W3` and `video.cut` are exit 3 `gate_open`. You may still run `frames.contact` and `speech.transcribe` (they only inform) to answer the user's notes.

When you must change a row after the gate passed (a check forces new in and out points), keep the change small: same moment, same id. `doc put` the plan again, and write the change and its reason to the feed: `mycs say "<row id> now starts at <s>" --why "<the check and its value>"`. The user sees it at the final gate. A different moment needs the gate again.

### 3. Pilot clip (W3, production)

Make the first row end to end before the others: it shows the crop and the captions on one clip before you spend time on all of them.

```sh
mycs stage W3
mycs run video.cut --source <source_id> --in <in_s> --out <out_s> --crop-x <crop_x> --slot <row id>
mycs run frames.contact --source <clip_id> --count 3
```

- Leave out `--crop-x` when the row has no `crop_x` (the crop is then centred).
- `video.cut` records the checks `duration`, `size`, `black_frames`, `no_bars` and `audio`. Save its `asset_id` (`<clip_id>`). It crops inside any black bands of the source (a letterboxed or windowboxed video), so the clip has none; `no_bars` fails only when a band is left.
- Open the contact sheet. Is the speaker's face inside the frame, and is nothing important cut off at the sides? Record what you saw:

```sh
mycs check record --asset <clip_id> --kind looked --name framing --verdict pass --note "<what you looked at and found>"
```

Use `--verdict fail` when the crop is wrong, then cut again with a new `--crop-x` (a new take of the same slot), and reject the bad take: `mycs asset status <clip_id> reject`. When you cannot read images, record `--verdict not_run --note "cannot view images"`; the user then accepts it at the final gate.

Then caption it (W4 work, done here for the pilot):

```sh
mycs run captions.make --clip <clip_id> --transcript <transcript_id>
mycs run captions.burn --clip <clip_id> --plan <plan_id> --deliverable <row id>
mycs run frames.contact --source <version_id> --count 3
mycs check record --asset <version_id> --kind looked --name captions --verdict pass --note "<what you looked at and found>"
mycs gate open pilot-take --title "Pilot clip <row id>: crop and captions OK for all clips?" --asset <version_id>
mycs wait
```

- Run `captions.burn` only when all 4 checks of `captions.make` pass (see the `min_on_screen` bullet below).
- `<plan_id>` is the `asset_id` of `captions.make`; `<version_id>` is the `asset_id` of `captions.burn`, which also prints `"version":{"deliverable","version","path"}`: the file is `renders/<row id>/v<N>.mp4`.
- On the contact sheet: the caption lines are readable, inside the frame, and do not cover the face.
- `captions.make` already shows a failed `min_on_screen` (a caption line under 0.8 s); `captions.burn` would record it on the version, where it blocks delivery. Its evidence names the shortest line and its time (`mycs status`, or the `check` line). `captions.make` already fixes a short line inside the clip: it joins the caption before it, else the one after it (as one or two rows), else words move between the two captions so both show 0.8 s; and a line stays on screen into the silence after it. So a failure means a line at the clip start or end has no room: the cut starts or ends mid-sentence, or too close to the words. Move `in_s` or `out_s` (the one the evidence time points at) to a sentence bound (see Craft), then cut again, reject the old take (`mycs asset status <clip_id> reject`), and make the plan again from the new clip.

### 4. The other clips (W3 and W4)

For each other row, run the same commands as the pilot: `video.cut`, `frames.contact`, the `framing` check, `captions.make`, `captions.burn`, `frames.contact` on the version, the `captions` check. Use the crop and caption choices that passed the pilot. Then:

```sh
mycs stage W4
mycs gate open version --title "All <N> clips are captioned" --detail "<one line per clip: id and version path>"
mycs wait
```

Optional, to measure a clip: `mycs run video.probe --source <version_id>`. Its checks sit on the report and only inform; a `loudness` fail there is normal, because `deliver.platform` sets the loudness.

### 5. Review and the final gate (W5)

```sh
mycs stage W5
```

A standard run needs an independent review: a reviewer that did not make the clips and does not see your reasoning. Start a subagent (or the reviewer command the user set up) and give it, for each clip: the version file path, its contact sheet path, the plan row (title, hook, why) and the brief. Ask for a score from 1 to 10 and a pass or fail with one concrete fix for each problem. It checks: the clip makes sense alone, the hook lands in the first 3 s, it ends on the payoff, the captions match the speech and are readable, the crop keeps the speaker. Record its result on each version:

```sh
mycs check record --asset <version_id> --kind reviewed --name reviewer --verdict pass --value <score> --note "<the reviewer's findings>"
```

- No subagent and no reviewer command: record `--verdict not_run --note "no reviewer available"`. The final gate then offers `accept-not-run`. Say so in the gate `--detail` and in chat: the clips ship only when the user answers `accept-not-run`; `approve` alone leaves them blocked.
- A reviewer `fail`: fix it (a new cut or a new caption version), then review the new version. At most 2 review rounds per clip; then ask the user.

```sh
mycs gate open final --title "Deliver these <N> clips to <platforms>?" --detail "<one line per clip: id, version path, review score>"
mycs wait
```

#### Notes: the next round

While the final gate waits, the user watches each clip in the review room of the page (W5, media mode) and pins notes to it: a tap on the video pins a note at that time, a drag pins it to a region of the frame. The `notes` answer closes the round. Then read every note:

```sh
mycs note list --open --json
```

For each clip with notes, in this order:

1. Find the moment: `at_s` (and `end_s`) are seconds in the version; `region` is the part of the frame (`x,y,w,h` as fractions). Make a contact sheet of the version (`mycs run frames.contact --source <version_id> --count 6`) and read the transcript words at that time.
2. Decide the fix. A note on the start or the end ("start on the claim", "it ends too early") moves `in_s` or `out_s` to another sentence bound (see Craft): cut again with `video.cut --slot <row id>`, reject the old take, caption the new clip. A note on the framing changes `--crop-x`. A note on the captions needs a new `captions.make` and `captions.burn`. Keep the plan row id; `doc put` the plan again when in or out points move, and write the change to the feed (`mycs say`).
3. `captions.burn` records the next version (`renders/<row id>/v<N+1>.mp4`). Reject the version it replaces, so its checks stop blocking delivery: `mycs asset status <old_version_id> reject`.
4. Record the `captions` check on the new version and have the reviewer look at it again (step 5 above).
5. Answer each note, with the version that addresses it:

```sh
mycs note reply <note> "<what you changed, with the measured value when there is one>" --addressed-in <N+1>
```

A note you cannot or should not follow (it asks for a moment outside the plan, or breaks a check): reply without `--addressed-in` and say why, in one sentence. Every note gets an answer before you open the final gate again; the page shows each answer under its note and the check diff of the new version against the old one.

Then open the final gate again with the new versions in `--detail`, and `mycs wait`. After 3 rounds on the same clip, propose a new plan for it instead of a fourth version.

### 6. Deliver and end (W6)

```sh
mycs stage W6
mycs run deliver.platform --source <version_id> --platform <platform> --deliverable <row id>
mycs status
mycs end
```

- Run `deliver.platform` once for each clip and each platform the user picked. It prints `"delivered":"deliver/<platform>/<row id>.mp4"`.
- Exit 3 `delivery_blocked` with "failed its checks": the platform file missed a spec (most often `loudness`: speech with sharp peaks cannot reach −14 LUFS under the −1 dBTP peak limit). Nothing went to `deliver/`, and the failed file ships nowhere, so it does not block the other clips. Do not change the thresholds. Tell the user which clip, platform, check and value, deliver the other clips, and write it to the feed with `mycs say`. The user decides: leave that clip out, or change the threshold in their settings themselves.
- Exit 3 `final_missing`: the user has not passed the final gate (step 5). Go back to it: `mycs gate open final --title "<question>"`, then `mycs wait`. Exit 3 `gate_open`: a gate still waits for the user; ask them, or `mycs wait`.
- `mycs end` exit 0 closes the run. Tell the user where the files are: `deliver/<platform>/`.

## Craft

### Pick the moments

- **Read the whole transcript first.** Rank moments by quality, not by their place in the video. Spread the clips over the video, and mix calm and lively moments.
- **Standalone test.** A viewer who saw nothing else must follow the clip. Reject or widen a moment that opens on "so", "and", "this", "he" or "that" pointing back; that needs earlier context; that has a long lead-in before the point; or that stops before the payoff.
- **A good hook** lands in the first 1 to 3 s: a bold claim, a question, a surprising number, a conflict, or the result first. No greeting, no throat-clearing, no "as I said". If the strongest line comes 10 s in, start the clip on it.
- **Reject** a moment with crosstalk or music over the speech (the captions fail), a moment the brief excludes, a moment shorter than 10 s or longer than the platform cap, and a moment that overlaps another clip.
- **The batch** uses one crop logic and one caption style (the pilot's) for every clip.

### Length per platform

| Platform | Aim for | Upper limit in this studio |
| -------- | ------- | -------------------------- |
| `reels`  | 15–30 s | 180 s                      |
| `shorts` | 15–60 s | 180 s                      |
| `tiktok` | 21–34 s | 600 s                      |

Stay inside the user's length range first; use the "aim for" column when the user gave none. One clip can go to every platform the user picked when its length suits all of them.

### In and out points on sentence bounds

The transcript has segments with word times: `segments[{start, end, text, words[{start, end, word}]}]`.

- `in_s`: the `start` of the first word of the opening sentence, minus 0.15 s (but not before the `end` of the word before it).
- `out_s`: the `end` of the last word of the closing sentence, plus 0.3 s (but not past the `start` of the next word). Word ends often fall up to 0.25 s early, so the pad keeps the last syllable.
- A sentence ends at a word that ends with `.`, `?` or `!`, or before a pause of 0.6 s or more. Never cut inside a sentence: a cut mid-sentence leaves a caption line that fails `min_on_screen`.
- Take `in_s` and `out_s` from the word times, not the segment times: a segment can hold a long pause (applause after "Now,"), and a clip that opens on it loses its hook. Start on the first word after such a pause.

### Crop

- The clip is the largest 9:16 window of the source's picture (inside any black bands), centred at `crop_x`. For a speaker left of centre, `crop_x` is about the x of the face divided by the frame width (for example 0.35).
- A wide shot with two speakers or slides does not fit in 9:16. Tell the user, and propose to drop the moment or to centre on the one who speaks.
- A source with black bars around the picture (letterbox, pillarbox or windowbox) needs nothing from you: `video.cut` finds the picture inside the bars, crops to it, records the box in its settings, and its `no_bars` check fails if a bar is left. A small picture inside wide bars gets soft when it is scaled up to 1080×1920; say so at the plan gate.
