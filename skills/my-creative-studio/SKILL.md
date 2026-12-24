---
name: my-creative-studio
description: 'Runs a creative media job (clips from a long video, promos, explainers, dubs, stills, motion graphics and more) as a studio does, with the mycs CLI: brief, a matching workflow, plan, tools, checks, user gates, versions and delivery, watched on a live studio page. Use when the user asks to cut clips from a talk or film, or to run a video, image or audio job with approvals.'
---

# my-creative-studio

You direct a creative job with the `mycs` CLI. Every step you take is a command; the command writes the record, and the studio page shows the user what happened from those records. You never report a result that a command did not print.

**Command:** `mycs` below means `mycs` on PATH when `command -v mycs` finds it, else the full path `"<folder of this SKILL.md>/scripts/mycs"`. Call that full path in every command. The launcher picks Node 22.12 or later and, on its first run or after an update, installs the dependencies and builds the CLI (setup lines go to stderr; stdout stays the CLI's JSON).

**Use it** when the user wants a media job made with checks, versions and their say where it costs money: short vertical clips with captions from a long video (a talk, an interview, a lecture, a film; [workflows/clips.md](../../workflows/clips.md)), or any job a workflow covers (section 2).
**Do not use it** for a one-off ffmpeg command.

## Rules you never break

1. **Never answer for the user.** At a gate that waits (`"waiting":true`), ask the user and wait. A free job has no such gate (section 3, step 2). Add `--by user` only to relay what the user said, in their words. The CLI cannot tell who typed a command; this rule is yours to keep.
2. **One command at a time.** Run one command, read its JSON line and its exit code, then run the next. Use the ids that a command printed (`r1`, `as_…`, `ck_…`); never guess an id.
3. **Do not change who decides or what may be spent.** Do not pass `--budget` or `--gates`, and do not run `mycs gates set` or `mycs budget set`, unless you relay the user's own words with `--by user`.
4. **Do not touch the records.** Never edit or delete files in `.my-creative-studio/`, `assets/`, `renders/` or `deliver/`. A new output is a new file that a command makes.
5. **A check that did not run is `not_run`, never `pass`.** Record what you really did.

## 1. Install check

```sh
mycs doctor
```

- The doctor lists every program, model and package any tool or command can use, in blocks: **Required** (Node.js, ffmpeg, ffprobe), **Optional** (uv, Blender, c2patool, cloudflared, Tailscale, npm, Remotion), **Models** (`·` downloads once, on first use; the size is on the line), then this machine and the studio settings. A missing line names the tools and commands it disables; `--json` gives each check with `state`, `version`, `needed_by` and `optional_for`.
- Exit 0 and `✓` in Required: the studio works. An `!` in Optional matters only when the job needs a tool it disables (the clips workflow needs `✓ uv`; motion needs Remotion, 3D needs Blender). `mycs workflow show <name>` and `mycs tools` read the same list and say what this machine misses.
- Exit 1, or an `!` line the job needs: show the user the `fix:` line under it, and stop until they have fixed it. `mycs setup` prints the install commands for this machine.
- `mycs: command not found`: use the launcher path of **Command** above. When it exits 1 before the doctor runs, show the user its message (no Node 22.12 or later, or a failed install or build) and stop.

## 2. Pick a workflow

A workflow is a ready plan for one kind of job (`mycs workflow list` shows them all: clips, platform variants, dubbing, product promo, explainer, short film, avatar spokesperson, music video, talking-head edit, screen demo, documentary montage, still image, motion graphics, 3D scene, voiceover or podcast). At the brief, find the one that fits what the user brings and what they ask for:

```sh
mycs workflow find --inputs video --outputs video:9x16 --json
mycs workflow show <name>
```

- `--inputs` is what the user brings: `video`, `audio`, `image`, `text`, `3d` (the brief itself counts as `text`). `--outputs` is what they ask for, with the aspect when it matters: `video:9x16`, `video:16x9`, `image:1x1`, `image`, `audio`. Add `--size` when you know it.
- `pick` is the best fit; `matches` ranks every workflow that fits, each with its `score` and `why`. Take `pick` unless the user's words fit the next one better; `pick: null` means none fits.
- Name your pick in the brief, `"workflow": "<name>"`, or `"workflow": "none"`, and start the run with `--workflow <name>`.
- `mycs workflow show <name>` prints the workflow with its sub-workflows (shared parts such as transcribe and captions). Read it in full before step 3: it gives the commands of each stage. Its first lines name the capabilities this machine lacks (`no tool yet`, or `no provider key: <variable>`). Tell the user at the brief what the job can and cannot make here, before any work.
- A workflow is a guide, not a track: adapt, mix or skip its steps when the brief asks; the rules below apply either way. With no fit, follow the run loop with your own steps.
- At the wrap, when the user wants to reuse how you ran a job that no workflow fit (or that you changed a lot), write the steps to `work/workflow.md` and save them: `mycs workflow new <name> --from <closest workflow> --file work/workflow.md --summary "<one line>"`. It writes to the user's studio home only and starts at `0 real runs`; a name the studio ships replaces the shipped one for that user. Start the file with a header that holds `part` (what one part of the job is called, and several) and `steps` (each stage in plain words, and what the user sees from it), the words the page shows; those of `--from` do not go with your text:
  ```markdown
  ---
  part: [picture, pictures]
  steps:
    - W0: Agree on the brief -> the brief in short
    - W3: Make the pictures -> each picture as soon as it is made
  ---
  ```

## 3. The run loop

Run every command in the project folder (or add `--project <dir>`). `--run <id>` picks a run; without it, a command acts on the latest run.

1. **Make the project.** `mycs init <dir>`, then work in `<dir>`. The user's files go in `sources/`; your working files (brief and plan JSON) go in `work/`.
2. **Start a run.**
   ```sh
   mycs run start --title "<title>" --size standard --workflow clips
   ```
   It prints `{"run":"r1"}`. The gate preset and the budget come from the user's home settings; with no `budget_usd` there, the run starts at $0. `mycs status` shows the budget. Never write `budget_usd` into the settings yourself.
   **A run at $0 is a free job: it never stops for an approval.** Do not ask the user for a budget or an approval, and do not wait for one: go on from the brief to `mycs end`, then tell the user that the files are ready in **Results** on the page, with its URL. Every gate passes at once (`"waiting":false`); still open each one, so the record shows it. The checks and the independent review hold as on any job, and every paid call is refused (`over_budget`). A gate waits on a free job only when the user asked for it: the `steer` preset, or one gate they want to answer (relay it: `mycs gates set --gate <gate> --mode ask --by user`), or when it already waited, or they answered it with `notes` or `reject`, before the budget became $0.
   **Ask for a budget only when the job needs a paid call** (generated pictures, video, speech or music that no free tool makes): tell the user the cost, then relay their amount with `--budget <usd> --by user` at the start, or `mycs budget set <usd> --by user` on a run that is under way. After a raise from $0, the automatic passes of `concept-and-budget` and `storyboard` no longer count: with the default preset, open `concept-and-budget` again with the cost in the question, and `storyboard` when the plan has paid parts, and wait for the user before the first paid call.
3. **Open the page.** `mycs serve` keeps running, so never run it in the foreground. Start it as a background command (your tool's background option, or `mycs serve > work/serve.log 2>&1 &` in a shell). Then run `mycs serve --status`: it only reports and never starts a server. It prints `{"url":"http://127.0.0.1:<port>"}` and exits 0 while the server runs; it exits 1 while the server has not started yet or after it stopped. On exit 1, wait a second and run `mycs serve --status` again; when it still exits 1, read the server's log, start the server again in the background, and check once more. Never run a plain `mycs serve` to read the URL: when no server runs, it starts one in the foreground and blocks you. Give that URL to the user: they watch the run there and can answer gates there. Put the URL that `mycs serve --status` prints next to every render, review and delivery you report, unless the user or another skill names a different page for progress: a file path alone shows the user nothing. If the server stops while the run goes on, start it again the same way and give the user the new URL. After `mycs end`, never start or restart `mycs serve`: a server that still runs may stay, but when it stops (your tool's background time limit, for one), leave it stopped and tell the user that `mycs serve` in the project folder opens the page again.
4. **Enter each stage** when you start its work: `mycs stage W0` (brief), `W1` concept, `W2` pre-production, `W3` production, `W4` post, `W5` review, `W6` delivery, `W7` wrap. A workflow names the stages it uses. Then read the stage guide: `mycs craft show W0` (section 4). The log takes the plain name of the step, and what the user sees from it, from the workflow, and the page shows both.
   **Every stage gives the user something to see before you leave it**: a document (`mycs doc put`), a take in a slot, a version, a delivered file, or an early result (`mycs show`, step 6). A tool run or a file with no slot does not count. Until then a later stage is refused (`nothing_shown`). When there is truly nothing worth showing, say why, and the user reads it on the page: `mycs stage W3 --nothing-to-show "<why>"`.
5. **Write the brief and the plan** as composed blocks, from JSON files you write:
   ```sh
   mycs doc put brief brief --file work/brief.json --title Brief
   mycs doc put storyboard plan --file work/plan.json --title "Clip plan"
   ```
   `mycs doc put --help` shows the shape of each block. A body that does not fit its schema is exit 1; the error names the field. A later `doc put` with the same id replaces the block. **The plan lists every part of the job**, one storyboard row per part (a clip, a scene, a picture, a section of a sound), also when the job has only one, and the page follows each part by its row. A row needs an `id` (use it as the `--slot`, `--part` or `--deliverable` of the part) and a `title`; give `in_s` and `out_s` together, or leave both out for a part with no times, such as a picture; `hook` and `why` where they say something. The deliverables of the plan are what the run promises: each storyboard row is one (a clip), unless the rows are parts of finished files (the scenes of a film, a reel and its loop); then list those files in the storyboard's `deliverables` (`id` as the `--deliverable` you will use, `title`, `length_s`). When several files have parts of their own, each row names its file: `"deliverable": "<id>"`. Write a short line to the feed when it helps the user follow: `mycs say "<what happened>" --why "<reason>"`.
6. **Bring in sources and run tools.**

   ```sh
   mycs asset add sources/<file> --licence <licence> --source "<url or text>"
   mycs tools
   mycs run <tool> --help
   ```

   `mycs run <tool> …` makes one file and prints `{"asset_id","path","type","cost_usd","parents","checks"}`. Each tool records its own measured checks. Read `path` to open the file. A check with `"verdict":"fail"` on a take or a version blocks delivery: read its evidence (`mycs status` shows the value and the threshold), make a new take that fixes it, and reject the failed one (step 7). Workflows name the usual fix of each check.
   **Editing tools** (free, local; read each tool's craft note first, `mycs run <tool> --help` names it): `source.search` and `source.get` find and download public-domain or openly licensed footage with its licence record; `scene.detect` lists the shots of a source and `video.search` finds moments by what is said or shown; `video.assemble` renders an edit list (a JSON asset you add) into a version; `video.reframe` crops a cut to 9:16 and follows the subject; `video.zoom` zooms a screen recording from a zoom list. Every tool that encodes video uses the machine's hardware encoder and decoder when it has them (`mycs doctor` shows them) and records them as `encoder` and `decoder` in the asset's settings. A step whose output only feeds a later step (a cut, a caption burn, an assembly, a reframe) writes hardware H.264 at high quality, the fastest path; for a quality-first job the setting `"intermediates": "prores"` writes ProRes `.mov` files with H.264 previews for the page instead, so only the delivery encodes lossy, and `mycs end` removes them. Steps that do not depend on each other (one clip's cut, captions and burn, per clip) run side by side with `mycs batch <file>`; `mycs bench` measures this machine once. The model tools (`speech.transcribe`, `image.cutout`, `image.upscale`, `video.reframe`, `audio.separate`) take `--device auto|cuda|mps|cpu`: `auto` runs on an NVIDIA or Apple GPU when the tool has a path for it, else on the CPU, and a GPU that cannot start falls back to the CPU. The asset's settings record the `device` (and the `backend`, except for `audio.separate`), and `device_note` says why it fell back; keep `auto` unless the user asks.
   **Heavy steps run on the GPU**, also a step you do outside the mycs tools (yt-dlp, ffmpeg or Whisper by hand). Encode with the hardware encoder that `mycs doctor` names on its `Video encoder` line (such as `h264_videotoolbox`), never with libx264 when the machine has one. Transcribe with `mycs run speech.transcribe` (`--device auto` takes the GPU: `mps` on Apple Silicon, `cuda` on NVIDIA), never with a Whisper script of your own on the CPU. Never transcribe a clip of a source that has a transcript: `captions.make --transcript <transcript_id>` takes the clip's words from the source transcript. Start at most 2 heavy jobs (encode, transcribe, render) at the same time yourself; `mycs batch` keeps its own limit.
   **Stills** (thumbnails, posters, carousels, crop and format sets) use free local tools: `image.upscale` and `image.cutout` prepare a photo, `design.render` draws a JSON layout spec with checked type (`text_fits`, `text_in_safe`, `contrast`), `image.crop` fills a named size around the subject, `image.format` writes the file a platform takes. One run makes one file: a set or a carousel is one run per member, each in its own slot (`--slot slide-1`, `--slot slide-2`, …). The tools' `craft` notes give the spec format and the commands.
   **Sound** is local and free: clean a recorded voice with `audio.clean`, split music into stems with `audio.separate --stem accompaniment|vocals|drums|bass|other`, get the beat grid with `audio.beats` (cut on its `beats` and `downbeats`), and mix voice, music and effects with `mycs run audio.mix --spec work/mix.json --slot mix` (spec format: `techniques/mixing-and-ducking`; the music ducks under the voice, the mix ends at -16 LUFS by default). A clip with cuts inside it or muted words (a swear) gets its sound baked the same way before a motion render: a track's `segments` and `mutes` are joined, faded and muted at sample precision, and the `edges` and `mutes` checks measure each join and range. Play that WAV at volume 1; never fade or mute with a per-frame `<Audio volume>` (spec: `techniques/mixing-and-ducking`, "Baked clip sound").
   **Paid generation** (`image.generate`, `image.edit`, `video.generate`, `speech.generate`, `avatar.generate`, `video.lipsync`, `music.generate`, `sfx.generate`, `speech.design`, `speech.dub`) costs the user money: read [references/paid-calls.md](references/paid-calls.md) before you plan or price a paid part, and never make a paid call without it.

   **Let the user see the work.** The studio page shows each tool run by itself: what runs, for which clip, for how long, and when it failed or died. Pass `--part <id>` (a deliverable or slot of the plan) when the call names no slot or deliverable and its input files belong to none. For slow work by hand, with no mycs tool (writing hooks, building a layout, a script of your own), say it when you start and when you are done:

   ```sh
   mycs work start "Writing the hooks" --part <id>
   mycs work end <work> --failed --why "<reason>"
   ```

   Leave out both flags when it went well; use `--dropped` when you gave it up. As soon as there is something worth a look, show it, long before the part is finished: `mycs show <asset_id> --part <id> --title "First look"`, or `mycs show --text "<the hook>" --part <id>`. A shown result is no take, version or pick, so it changes no gate and no check. Show also a take whose slot is no part of the plan (a cleaned voice, a soundtrack): the page lists the parts of the plan, so without it the user does not see that file. A shown result does count as something to see from the stage (step 4).

7. **Record what you checked.** After you look at an image (a contact sheet from `frames.contact`):
   ```sh
   mycs check record --asset <asset_id> --kind looked --name framing --verdict pass --note "<what you saw>"
   ```
   A check recorded again with the same asset, kind and name keeps its id; the new verdict replaces the old one. Reject a take you replace: `mycs asset status <asset_id> reject` (its checks then stop blocking).
8. **Ask at a gate, then wait.**

   ```sh
   mycs gate open <gate> --title "<question>" --detail "<what to look at>"
   mycs wait
   ```

   Gates: `brief`, `concept-and-budget`, `storyboard`, `pilot-take`, `version`, `final`. `gate open` prints `"waiting":false` when that gate is `auto` (every gate of a free job, or as the user's preset sets it): go on and do not ask. With `"waiting":true`, tell the user the question, the answers (`approve`, `notes`, `reject`, and any `--options` you gave) and the page URL. Then:
   - The user answers in chat: relay it, `mycs gate resolve <gate> <answer> --by user` (add `--note "<their words>"` for notes).
   - The user says they answered on the page, or your tool lets you work while you wait: `mycs wait`. It returns within 50 s:

   | `wait` prints         | Do this                                                                |
   | --------------------- | ---------------------------------------------------------------------- |
   | `"status":"resolved"` | Read `answer` and `note`. See the answers below.                       |
   | `"status":"waiting"`  | Nobody answered yet. Run `mycs wait` again, or end your turn and ask.  |
   | `"status":"paused"`   | The user paused the run. Do no work. Ask the user; they resume it.     |
   | `"status":"stopped"`  | The run is stopped. Do no more work on it. Tell the user.              |
   | `"status":"idle"`     | No gate is open. Go on with the next step.                             |
   | `"status":"notes"`    | The user wants a change to a finished job. Do step 14.                 |
   | `"status":"ended"`    | The job is finished and the user wrote no note. Run `mycs wait` again. |

   A field `open_notes` (also in what `mycs stage` prints) lists the user's notes with no answer yet: act on them before you go on (step 11).

   Answers: `approve` or one of your options passes the gate, so go on. `notes`: do what the note asks, put the changed block or make a new version, and open the same gate again. `reject`: stop that work and ask the user how to go on.

   While a gate waits, the run cannot move past it: a later `mycs stage`, a tool run that makes a take, a version or a delivery, `mycs version add`, `gate open` of another gate and `mycs end` are refused with `gate_open`. You may still read (`mycs status`, `mycs wait`), write to the feed (`mycs say`), revise what the gate shows (`mycs doc put`, then `gate open` of the same gate), record checks, bring in a source, and run the tools that only inform (`speech.transcribe`, `frames.contact`, `video.probe`, `scene.detect`, `video.search`, `source.search`, `source.get`) without `--slot`.

9. **Versions.** A finished file for the user is a version of a deliverable: `renders/<deliverable>/v<N>.mp4`. `captions.burn` records it for you. A file you made another way: `mycs version add <deliverable> --asset <asset_id>`.
10. **Review.** A `standard` or `full` run needs an independent review before the final gate: a reviewer (a subagent, or the reviewer command the user set up) that did not make the work. Record its result on each version: `mycs check record --asset <asset_id> --kind reviewed --name reviewer --verdict pass --value <score> --note "<findings>"`. With no reviewer, record `--verdict not_run`; that blocks delivery until the user accepts it (step 12), also on a free job, so use a reviewer when you can.
11. **Review rounds (notes).** At the final gate the user can pin notes to a version on the studio page: at a time, a time range or a region of the frame. The `notes` answer closes the round. Then:
    ```sh
    mycs note list --open --json
    ```
    It prints `{"run","round","notes":[…]}`; each note has `note` (its id), `deliverable`, `version`, `at_s`, `end_s`, `region` (fractions `x,y,w,h` of the frame) and `text`. Open the version file at that time (`frames.contact`, or read the transcript) and do what each note asks. Make the next version of each deliverable that has notes (a new cut or caption run, or `mycs version add`), reject the version it replaces (`mycs asset status <old_version_id> reject`), check and review the new version (steps 7 and 10), then answer every note:
    ```sh
    mycs note reply <note> "<what changed>" --addressed-in <version>
    ```
    For a note you did not act on, reply without `--addressed-in` and say why. Then open the final gate again: the user sees each answer under its note and compares the versions. When the user gives a note in chat, relay their words: `mycs note add "<their words>" --asset <version_id> --at <seconds> --by user`. Never write a note yourself: an agent note is refused with `needs_user`. Notes and answers are allowed while a gate waits. After 3 rounds on one deliverable, propose a new brief to the user instead of a fourth version.
12. **Final gate, deliver, end.**
    ```sh
    mycs gate open final --title "Approve these 3 clips as finals?"
    mycs wait
    mycs run deliver.platform --source <asset_id> --platform tiktok,reels,shorts --deliverable <name>
    mycs run deliver.file --kind rights --deliverable rights-log
    mycs end
    ```
    On a free job the final gate passes at once: deliver, end, then tell the user that the files are ready. When the final gate asks, it asks the user to approve the finals; name how many (`Approve these 3 clips as finals?`). Run `deliver.platform` once per deliverable with every platform the user picked (`--platform tiktok,reels,shorts`): it writes one file that serves them all and counts it delivered for each. Deliver per platform only when the specs conflict (the tool says so). Do not ask the user about a copy per platform. A stream of the approved file that already meets the spec is copied with no encode; only what is off spec is encoded, and the file's settings say which (`video_stream`, `audio_stream`). Files with no platform preset (a master, an audio master, an image, SRT or VTT subtitles, a zip, the rights log) go through `mycs run deliver.file --kind <kind>` under the same rules; deliver the rights log last (`mycs craft show techniques/delivery-files`). When the final gate asks (the default on a job with a budget), `deliver.platform`, `deliver.file` and `mycs end` need the user's pass at it first (`final_missing` until then). When a check did not run (`not_run`), `gate open final` adds the answer `accept-not-run`. Tell the user which checks did not run and why: only the answer `accept-not-run` lets those files ship; `approve` alone leaves delivery blocked. On a free job, first run the check or fix what stops it; when it cannot run here, this is the one question left for the user: when they accept it, relay it with `mycs gates set --gate final --mode ask --by user`, `gate open final`, and `mycs gate resolve final accept-not-run --by user`. A delivery that prints `notices` (such as a C2PA label signed with the test certificate) has facts no check measures: tell the user each one, word for word.
    The user's pass covers only what they saw: the versions, takes, picks and check results at their answer, and the files in the run then. Make and check everything that ships before you open the final gate. The file a delivery ships (its `--source`) must be a version, take or pick at the pass: pick a file that is none of them (a still, a zip you made) first, with `mycs asset status <asset_id> pick`. Every other input of a delivery (the `--video` of subtitles) must be in the run at the pass. Subtitles ship as the user read them: make them before the gate with `mycs run subtitles.make --source <transcript> --video <cut> --deliverable <cut>-subtitles` (a version the gate shows as text), and deliver that version. A new version or take, a pick, a check recorded again with a new verdict (also a `not_run` check you now record as `pass`) or a new check on what ships after the pass makes it stale: deliveries and `mycs end` are refused with `final_stale` until you open the final gate again and the user passes it on the run as it is now. While the final gate waits, do not pick or record checks: a pass on the page is refused (`gate_changed`, shown to the user) when what ships changed after what the page showed, and the user must answer again.
    A note after delivery: make the next version, take it through review, let the user pass the final gate again (a free job needs no pass), then run the same delivery with the new version as `--source` and the same `--deliverable`. The tool moves the earlier file to `deliver/superseded/<deliverable>.<asset id>.<ext>`, records the move, writes the new file under the old name and prints `"superseded"`; then deliver the rights log again (`mycs craft show techniques/delivery-files`). Never move, rename or delete a file in `deliver/` yourself. Any other delivery over a delivered file is refused with `already_delivered`.
    `mycs status` shows at any time what waits, what blocks and the spend. A stop is final: a stopped run cannot be resumed or ended, and makes no more takes, versions, deliveries or uploads, so only the user stops a run. To quit without delivery, ask the user, then `mycs stop --by user --reason "<their reason>"`; the stop writes the wrap report, so do not run `mycs end` after it. To hold the work while you ask, `mycs pause --reason "<why>"`.
13. **Wrap (W7).** `mycs end` writes the wrap report to `wrap/<run>.md` and `wrap/<run>.json` and prints their paths and `proposed_lessons`. The report holds what was promised against what was made (`delivered`, `finished` with no export for a platform, or `missing`), the checks and review rounds, the spend reserved and settled per provider, the time per stage, the tools with their devices and encoders, the rights and AI-made summary, the delivered files, and the lessons. Show the user the summary and where the file is (the studio page shows it at W7). Then go through the proposed lessons:
    ```sh
    mycs wrap --json
    mycs learn add "<one rule another job can follow>" --from-note <note_id>
    ```
    `report.lessons.proposed` lists each user note and each check that failed at some point. Each item has no id of its own: `from` names its source, `{"kind":"note","note":"<note_id>"}` or `{"kind":"check","check":"<check_id>"}`, and `about` says what happened. For each one that teaches a rule, write the rule in generic terms (no names, keys or client material) with `--from-note <from.note>` or `--from-check <from.check>`; skip the rest. A lesson goes to the project layer by default, under `gotchas/<workflow>` unless you name a note (`--note engines/<family>`, `--note stages/w4-post`). Ask the user which lessons should apply to every job; for those, run `mycs learn add … --layer home --by user`, or `mycs learn promote <lesson> --by user` for a project lesson (`mycs learn list` prints the ids). A home lesson never goes into the shipped notes by itself: `learn promote` says when it is a candidate and how to share it (a pull request to the studio repository).
14. **Listen after the end.** The page opens a finished job on **Results**, where the user plays each file and asks for a change. Tell the user that the finals wait there, with the page URL. Then leave one wait running with your tool's background option, so a note reaches you:
    ```sh
    mycs wait --timeout 86400
    ```
    With no background option, end your turn: the page gives the user a line to paste to an agent. Start one wait per run, not more, before you start another run (a command takes the latest run unless `--run <id>` names one). It prints `{"status":"notes","notes":[…]}` when the user has written notes and then nothing for 15 seconds. Their note opened the job again, with its plan, files and spend as they were. Do step 11 for the notes: make the next version, check and review it, and answer every note with `mycs note reply <note> "<what changed>" --addressed-in <version>`. Deliver again what you delivered before (step 12, "A note after delivery"), run `mycs end`, tell the user what changed, and start the wait again. On a job with a budget the gates ask as before. On `{"status":"ended"}` nobody wrote: start it again while your session lasts. A stopped job never opens again: a note on it is only saved.

## 4. Craft notes: read before you make

The studio ships short notes on how to make good work ([craft/](../../craft/README.md)): **engine** notes per paid model family (prompt structure, limits, failures, cost tips), **technique** notes (loudness, captions, reframing, chaining clips, encoding, Remotion), **principles** (editing, pacing, shot variety, colour, type, composition, sound, the "AI look" mistakes) and **stage** guides (what good looks like at W0 to W7 and how to review it). `mycs craft show <note>` prints one note merged with what the user's studio home and this project add (their lessons come under "From your studio home" and "From this project"; follow them over the shipped text). It reads only; it never costs money.

| When                                  | Read                                                                                                     |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| You enter a stage (`mycs stage W2`)   | `mycs craft show W2` (the stage guide; review the stage's work against it before its gate)               |
| Before the first paid call of a model | the note in the model's `craft` field: `mycs models <capability> --json`, then `mycs craft show <craft>` |
| Before you use a tool the first time  | the notes in its `craft` field (`mycs tools --json`, or "Read first" in `mycs run <tool> --help`)        |
| You plan, cut, mix or caption         | `mycs craft list --kind principle`, then the principle that fits                                         |

- A note marked `! stale` has a model or date that changed since it was checked: trust the model list (`mycs models`) over the note for limits and prices, and tell the user once.
- Never edit the shipped `craft/` folder, and never write lesson files by hand: `mycs learn add` writes a lesson for this project (`.my-creative-studio/craft/`), and with `--layer home --by user` one for every job of the user (their studio home's `craft/`), only when the user asks. A taste note (`taste/…`) holds the user's own preferences and lives only in the studio home.

## 5. More rules: read each at its moment

| When                                                                                          | Read first                                                         |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Before you plan, price or make anything with a paid tool                                      | [references/paid-calls.md](references/paid-calls.md)               |
| Before a title card, a lower third, kinetic type or any other motion from code, or a 3D model | [references/motion-and-3d.md](references/motion-and-3d.md)         |
| The user asks to share the run, or for a link or a copy of the page                           | [references/sharing.md](references/sharing.md)                     |
| The user asks for the edit in a desktop editor, or to post a file                             | [references/export-and-upload.md](references/export-and-upload.md) |
| The user asks for earlier runs, or a file of an earlier run would help this one               | [references/library.md](references/library.md)                     |

## Output contract

| Exit | Meaning                     | Where                                                               |
| ---- | --------------------------- | ------------------------------------------------------------------- |
| 0    | Done                        | One JSON line on stdout (a command that writes, or a `--json` read) |
| 1    | Error: fix it and run again | `{"error","hint"}` on stderr; do what `hint` says                   |
| 3    | Refused by a studio rule    | `{"refused":true,"code","message"}` on stdout                       |

On exit 0, stderr can also hold progress or warning lines from helper programs (uv, the speech model); the result is the JSON line on stdout. A refusal message always names the step that unblocks it. Do that step; never work around a refusal, and never change a check threshold in the settings to get a pass: that is the user's call.

| Code                | When                                                                                                                                                                                                                                                                                        | What unblocks it                                                                                                                                                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `needs_user`        | You tried a user decision: an answer at an `ask` gate, a budget, a gate preset, a resume of the user's pause, a review note, a stop                                                                                                                                                         | Ask the user. Run it again with `--by user` only with their own answer. To hold the work meanwhile, `mycs pause`.                                                                                                                                       |
| `note_not_found`    | `mycs note reply` names a note the run does not have                                                                                                                                                                                                                                        | `mycs note list --json`, then reply with one of its `note` ids.                                                                                                                                                                                         |
| `version_not_found` | `mycs note reply --addressed-in` names a version that does not exist, or is not later than the note's version                                                                                                                                                                               | Make the next version first, then reply with its number; or reply without `--addressed-in`.                                                                                                                                                             |
| `gate_open`         | A gate waits for the user, and you tried to move past it: a later stage, a take, a version, a delivery, another gate, `mycs end`                                                                                                                                                            | Ask the user the gate's question, then relay their answer: `mycs gate resolve <gate> <answer> --by user`; or, when they answer on the page, `mycs wait`. Then run the command again.                                                                    |
| `nothing_shown`     | `mycs stage` of a later stage while the user can see nothing from the current one on the page                                                                                                                                                                                               | Show what came out of it (`mycs show <asset_id>` or `mycs show --text "<the result>"`; a document, a take, a version or a delivered file counts too), then run the command again; or give the reason: `mycs stage <next> --nothing-to-show "<why>"`.    |
| `final_missing`     | a delivery (`deliver.platform`, `deliver.file`) or `mycs end` while the final gate asks and the user has not passed it                                                                                                                                                                      | `mycs gate open final --title "<question>"`, then `mycs wait` (or relay the user's answer with `--by user`). After `notes` or `reject`, do what the user asked first.                                                                                   |
| `final_stale`       | a delivery or `mycs end` after the run changed since the user passed the final gate (the message lists the changes), or a delivery of a file that was not a version, take or pick at that pass                                                                                              | Open the final gate again (`mycs gate open final --title "<question>"`) with the changes in the question, then `mycs wait` (or relay the user's answer with `--by user`). Then run the command again.                                                   |
| `asset_changed`     | `gate open final`, an answer that passes it, a delivery, an upload, `mycs snapshot` or a share push while a file of the run on disk is no longer the file the run recorded (replaced or edited after it was recorded, or its record rewritten to match); the page does not show such a file | Put the recorded file back; or add the new file as a new asset, take it through review, and ask the user at the final gate again. Never edit a recorded file in place.                                                                                  |
| `run_stopped`       | on a stopped run (also `--by user`): `mycs resume`, `gate open`, `mycs end`, `mycs work start`, a take, a version, a delivery, an upload, or a tool that is not an informing tool                                                                                                           | A stop is final. Tell the user; to go on with the job, start a new run (`mycs run start`).                                                                                                                                                              |
| `review_missing`    | `gate open final` or `mycs end` on a standard or full run with no `reviewed` check on a version or take                                                                                                                                                                                     | Record the review (step 10), also when it could not run (`--verdict not_run`), then run the command again.                                                                                                                                              |
| `delivery_blocked`  | a delivery (`deliver.platform`, `deliver.file`) or `mycs end` while a check fails or did not run                                                                                                                                                                                            | Fix what the check found and record the new result under the check id that the message gives; or reject the asset; or, for a `not_run` check, the user answers `accept-not-run` at the final gate (`mycs gate resolve final accept-not-run --by user`). |
| `already_delivered` | a delivery to a name in `deliver/` that holds a file, when the source is not a later version of the same deliverable that the user passed at the final gate (the same or an older version, another deliverable, no version, not passed), or the file is not a delivery of this run          | Do what the message says: to ship a change, make the next version and let the user pass the final gate, then deliver it under the same `--deliverable`; else use another `--deliverable` name. Never move or delete a file in `deliver/` yourself.      |

Lessons and the library add these codes: `lesson_text` (a lesson is one line of 12 to 400 characters), `secret_in_lesson` (the text holds a key or token: take it out), `wrong_layer` (a taste note outside the studio home: ask the user, then `--layer home --by user`), `unknown_note` (use a note from `mycs craft list`, or a kind folder such as `gotchas/<job>`), `lesson_cap` (the note holds 20 lessons: put it under another note), `run_closed` (start a new run first; `mycs work start` on an ended run gets it too). A home lesson or a promote by the agent is refused with `needs_user`.

Sharing has two more codes. `private_term`: the snapshot holds a word from `share.private_terms`; nothing was pushed and the last good copy stays. The message names the place (`run.json events[N] (<type> <event id>)`), never the word: tell the user, who decides to take the word off the list or not to share. `share_paused`: the user paused the link; run `mycs share resume` only when the user asks.

Uploads add four codes, and share `needs_user`, `final_missing`, `final_stale`, `asset_changed` and `delivery_blocked` with delivery. `upload_disabled`: the user has not turned the add-on on for that platform; give them the file in `deliver/` instead. `not_delivered`: only a delivered file can go; upload an asset id the message lists. `already_uploaded`: the file is on that platform already (the message has its address); never post it twice. `upload_not_authorised`: no token, or the platform refused it; the user sets or renews it, then you run the upload again.

Paid calls add these codes. Each message names its unblock step; do it.

| Code                                              | When                                                                                                                    | What unblocks it                                                                                                                                                      |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `concept_gate_not_passed`, `size_quick`           | The user has not approved money at `concept-and-budget` (also after the budget was raised from $0), or the run is quick | Open the gate with the cost in the question and wait; a quick run makes no paid calls.                                                                                |
| `promise_not_locked`, `promise_mismatch`          | No promise yet, or the model is not the promised one                                                                    | `mycs promise lock …` on the model, then ask the user at `concept-and-budget` (a swap needs their pass).                                                              |
| `promise_swapped`                                 | You locked a new promise that the user has not approved                                                                 | Ask the user at `concept-and-budget`.                                                                                                                                 |
| `over_budget`, `over_provider_cap`                | The run is free ($0), or the worst case would pass the run budget or the provider's cap per run                         | On a free job, use a free tool instead when one does the work. Else ask the user: `mycs budget set <usd> --by user`, or they raise `spend_caps` in the home settings. |
| `production_stopped`, `run_paused`, `run_stopped` | Two takes of a slot failed, spend passed the budget, or the user paused/stopped                                         | Ask the user how to go on; do not retry.                                                                                                                              |

## Safe forms

- **Agent form (default):** `mycs run start --title "<title>" --size standard`, `mycs gate open …`, `mycs pause --reason "<why>"`, `mycs end`. These never need `--by user` (on a job with a budget, `mycs end` needs the user's answer at the final gate first).
- **Relay form (`--by user`):** only after the user said it, in this turn or as a standing answer they gave you for this run: `mycs gate resolve <gate> <answer> --by user`, `mycs resume --by user`, `mycs stop --by user --reason "<their reason>"`, `mycs run start … --budget <usd> --by user`.
- **Quotes:** put a title, a note or a reason in double quotes. A text with `$` goes in single quotes: `--title 'Approve the $5 budget?'`.
- **Files:** pass block bodies as files (`--file work/plan.json`), never as inline JSON. Give paths relative to the project folder.
- **Waiting:** use `mycs wait`; never `sleep`. It returns within 50 s (`--timeout <seconds>` sets another limit; use hours only for the background wait of step 14).

`mycs --help` lists every command; `mycs <command> --help` shows its options and an example.
