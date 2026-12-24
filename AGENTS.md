# Repository guide

This repo is the my-creative-studio agent skill and its Node CLI (`my-creative-studio`, short name `mycs`).

## Layout

- `src/cli/`: the CLI (commander): `program.ts` registers the commands and `main.ts` runs them; one module per command in `src/cli/commands/` (each exports a `register…(program)` function); `context.ts` owns the global `--project` and `--run` options and resolves the project, settings, run and hooks (a command never declares its own); `output.ts` holds the JSON output and exit-code contract.
- `src/core/`: the run format and its rules, with no CLI code: zod schemas (`schema/`), the event log and its lock, the projection of events into a run state (`fold-cache.ts` keeps the folded states of the log up to a byte offset in `.my-creative-studio/cache/fold.json`, so `mycs status` folds only the new events; the state is the same as a fold of the whole log), the gate, spend, stop and delivery rules (`rules/`), settings, hooks and the doctor checks (`doctor/requirements.ts` declares every program, model cache and package cache a tool or command can use; registry entries name them in `requires` and `optional`, and `mycs doctor`, `mycs tools` and `mycs workflow show` read that one list; `test/requirements.test.ts` fails on a program start or model download that is not declared). `writer.ts` is the one writer of user and agent events (authority rule, hook start); `actions/` holds the user actions the CLI and the page share (gate answers, run controls, review notes); `review.ts` holds the review room rules (check diff between versions, promise against delivered); `tools/` is the tool runtime (places a tool's output under `assets/<capability>/`, writes its asset record, `asset.add` and checks; for a paid tool it reserves the worst case first and settles or releases after); `spend-calls.ts` writes reserve, settle and release under the log lock and settles the calls of killed processes; `models.ts` loads the model list with the home drop-ins; `share/` makes snapshots (`run.json` without internals or source files, media named by content hash, the private-term check) and pushes them to the share targets (`dir`, `command`, `s3`), with `shares.json` and the follow loop; `keys.ts` looks up keys (the environment, then the home `keys_command`), and `provider-keys.ts` uses it for the paid providers; `secrets.ts` redacts the provider keys from every log write and CLI output; `export/` places an edit on whole frames and writes it as OpenTimelineIO and FCPXML for `mycs export` (pure, with golden files in `test/fixtures/export/`); `rules/upload.ts` holds the rules of the upload add-on (on only from the home settings, delivered files only); `wrap.ts` computes the wrap report of a run (browser-safe; the page draws it at W7) and `wrap-files.ts` writes it to `wrap/<run>.md|.json` at `mycs end`; `rights.ts` reads the rights of a file from its media sources (browser-safe), so the rights log, the wrap report and a library reuse say the same, both on the records of `readRightsRecords` (`src/tools/rights-log.ts`, which reads a legacy record as the rule that replaced it does); `lessons.ts` writes and reads the lessons, list items of craft notes in the project or studio home layer (`actions/learn.ts` checks them and writes `lesson.add` and `lesson.promote`; a home lesson and a promote need `--by user`); `library.ts` keeps the known projects in the studio home's `projects.json` and reads their runs into `library-view.ts` entries (browser-safe), and `actions/library.ts` reuses a library file in the current run with its rights record; `pure.ts` is the browser-safe part, the only core entry the page may import.
- `src/server/`: the studio page server (Hono) that `mycs serve` starts: the page API, the event stream (`tail.ts` follows the logs), the media files of asset records, the browser guard and the CSP (`app.ts`), and `serve.json` (`start.ts`); the library API (`/api/library`, `/library/media/<project key>/…` for recorded files of known projects only, `/api/library/reuse`). `static.ts` serves a snapshot folder read-only (GET and HEAD only) for `mycs share quick`, and `tunnel.ts` starts cloudflared or Tailscale Funnel in front of it. Page actions call `src/core/actions/` with `by: 'user'`.
- `src/tools/`: the local tools that `mycs run <tool>` starts, such as ffmpeg cuts and captions; `index.ts` maps each tool id to its implementation. `motion/` holds motion from code: the Remotion cache that `mycs motion install` fills on demand (`cache.ts`; Remotion is never a dependency of the CLI), `motion.preview` (an esbuild bundle of the agent's composition with the Remotion Player, which the page plays in a sandboxed frame from `/motion/:run/:asset`) and `motion.render` (Remotion bundle and render, then the checks). `scene3d/` holds the Blender tools (`scene3d.build`, `scene3d.render`, `scene3d.still`): they find the user's Blender (`src/core/doctor/blender.ts`, never installed by the studio) and run the scripts of `python/blender/` headless; tests use a fake Blender binary (`test/fixtures/fake-blender/`). `paid/` holds the paid generation tools and one adapter per provider (fal, Replicate, OpenAI, ElevenLabs, Google); tests point the provider URLs at a local fake server (`test/cli/fake-providers.ts`) and never reach a real provider. `upload/` holds the adapters of `mycs upload`, one per platform; tests point them at a local fake server too and never reach a real account. `timeline-check.ts` reads the exported files back (OpenTimelineIO through uv, `python/otio_check.py`) and validates FCPXML against Apple's DTD when the machine has it. Tests register a fake tool only in the test bundle `dist/test/mycs.mjs` (`test/fixtures/fake-tool/`). `bench/` holds the rows that `mycs bench` measures on generated samples; a step outside the video tools adds its own row with `registerBenchRow` (`bench/rows.ts`), as the model rows of `bench-ml.ts` do from `src/cli/commands/bench.ts`.
- `viewer/`: the studio page front end (React, Vite, Tailwind, shadcn/ui, TanStack Router). `npm run build` writes it to `dist/viewer/`. It imports core code only through `src/core/pure.ts`. A run opens on Now (`src/now/`): `model.ts` builds the whole view (headline, parts, steps, news) from the run state, the events and the asset records, and never from the workflow name, so it holds for every kind of job; Under the hood is the workbench (`src/shell/Workbench.tsx`). The page scripts have a size budget (`e2e/budgets.spec.ts`), so `vite.config.ts` leaves out library code the page never calls.
- `data/`: static data files that the tools and workflows read. `fonts/` holds the OFL caption fonts (source in its README); `tools/` holds one registry entry `<id>.json` per tool, compiled into the CLI by the build; `checks/` holds the check profiles (thresholds such as `social-9x16.json`), which the settings key `checks` can override; `platforms.json` holds the upload presets of `deliver.platform`; `models.json` holds the paid models per capability with their inputs and cost model, each price with its source URL and the date it was checked; `motion/scaffold/` is the Remotion project that `mycs motion init` copies; more is added by later work.
- `python/`: Python helpers that the tools start through `uv` (no global installs), such as speech-to-text (`transcribe.py`) and the face track of the talking-head checks (`face_track.py`); `blender/` holds the scripts Blender itself runs. The model helpers take `--device` and write an engine file (`backend`, `device`, `model`, `reason` of a fall back) that `src/tools/engine.ts` reads into the asset settings; `src/core/devices.ts` lists the devices of the machine.
- `swift/`: Swift sources of macOS helpers that a tool compiles on demand with `swiftc` into the studio home `cache/` (never committed or shipped as a binary), such as the Apple Vision subject finder of `video.reframe` (`vision-subjects.swift`, JSON lines on stdout; `src/tools/vision-subjects.ts` builds and runs it).
- `skills/my-creative-studio/`: the skill that ships to users, in the skills-pack layout (`skills/<name>/SKILL.md`) that skill installers link. `SKILL.md` holds the run loop, the CLI contract and the refusal codes, for the agent that runs a job; it is the one copy of the skill text. `scripts/mycs` is its launcher: it finds the repo root at `../../..` from its real path, picks Node 22.12 or later, runs `npm ci` and `npm run build` under a lock when `dist/` is missing or older than the lockfile or a build input (`BUILD_INPUTS` in the script; add a folder there when the build starts to read it), then runs `dist/mycs.mjs` (`test/skill-launcher.test.ts`). `test/skill-docs.test.ts` checks every `mycs` command in the skill, in `workflows/*.md`, `craft/**/*.md` and in `README.md` against the built CLI's `--help` (the help of every command is read in one process, `test/fixtures/help-dump/`), so a flag change fails the tests until the docs follow.
- `craft/`: the shipped craft notes that `mycs craft list|show` serves, one Markdown file with a header per note, in a folder per kind: `engines/` (N1, one per model family of `data/models.json`, which names it in `craft`), `techniques/` (N2), `principles/` (N3), `stages/` (N4, W0 to W7). The build reads and checks them once and compiles them into the bundle (`__MYCS_CRAFT__`, `scripts/cli-bundle.mjs`); `src/core/craft.ts` merges them with the studio home's and the project's `craft/` folders (append by default, `merge: replace` to replace) and finds stale engine notes for `mycs doctor`. Format, layers and staleness: `craft/README.md`; `test/craft.test.ts` checks every header, source and link.
- `workflows/`: the 15 shipped workflow templates, one Markdown file per kind of job (`clips.md`, `still-image.md`, …), and `sub/` with the sub-workflows they share (`transcribe`, `captions`, `platform-delivery`, …). Each has a header (`name`, `summary`, `inputs`, `outputs`, `size`, `layout`, `gates`, `sub-workflows`, `capabilities`, `needs`, `craft`, `checks`, `proven`; format in `workflows/README.md`) and its steps per stage. `src/core/workflows.ts` loads them in three layers (shipped, the studio home's `workflows/`, the project's `.my-creative-studio/workflows/`; a later file of the same name replaces the earlier one) and ranks them against a brief; `mycs workflow list|show|find|new` serves them, and `new` writes to the studio home only. The file name is the `--workflow` name; `mycs serve` sends each header's `layout` to the page (`/api/bootstrap`). `test/workflows.test.ts` checks every header, capability (against `data/tools/`), sub-workflow and craft link.
- `e2e/`: Playwright tests of the studio page, at a phone and a desktop size (`npm run test:e2e`), against a recorded clips run (`e2e/fixtures/clips-run/`, made by `e2e/fixtures/record.mjs`) served by the built CLI; they include the performance budgets.
- `evals/`: behaviour evals of the skill, one folder per job: `task.md` (the user's request, word for word), `fetch.sh` (gets the source: downloads it once to the ignored `evals/.cache/` and checks its sha256, or makes it with ffmpeg; media is never committed), `check.sh` (passes only on what a user can see: delivered files and their checks, gate answers by the user, the run ended), and for page jobs `answer-gates.mjs` (Playwright answers the gates on the studio page as the user). `evals/run.sh <job>` runs one with a fresh agent (`MYCS_EVAL_AGENT`); `--project <dir>` only checks a finished run. `lib/check.mjs` holds the shared checks.
- `schemas/`: JSON Schema files generated from the zod schemas. Do not edit them by hand.
- `bin/`: launchers (`mycs`, `my-creative-studio`, and `.cmd` versions for Windows). They check for Node 22.12 or later and run `dist/mycs.mjs`; unlike the skill launcher, they never install or build.
- `install.sh`: the one-command install of a clone for a user on macOS or Linux: checks Node and ffmpeg before it changes anything, runs the skill launcher once (install and build when needed), links `mycs` into a user bin folder, links the skill only with `--skills-dir`, and ends with `mycs doctor`; a second run changes nothing (`test/install.test.ts`, with a fake npm as in the launcher tests).
- `plugins/my-creative-studio-links/`: the Claude Code mod that draws the studio page link of each project a session used above the prompt (`hooks/register.tsx`); `.claude-plugin/marketplace.json` lists it (marketplace `my-creative-studio`). Its tests run with `claude plugin test plugins/my-creative-studio-links`, not in `npm run check`; bump its `plugin.json` version with every change.
- `dist/`: build output: the CLI bundle `mycs-cli.mjs`, the status bundle `mycs-status.mjs` (`src/cli/status-fast.ts`: answers the plain `mycs status` forms without loading the full CLI, and leaves help, other options and every error to it), the read bundle `mycs-read.mjs` (`src/cli/read-fast.ts`: the same for the plain forms of `note list`, `learn list`, `craft list` and `library list`, with the output code the commands share), `mycs.mjs` (the file the launchers run: it turns on Node's compile cache, prints the version of a plain `--version`, tries the status bundle when the call names `status` and the read bundle when it names `list`, else loads the CLI bundle), and the studio page in `viewer/`. Not committed.

## Commands

- `npm run setup`: makes a fresh clone or worktree ready (`npm ci`, build, Playwright Chromium, the `.claude/skills` link); safe to run again. `npm run setup:check` only reports what is ready and the fix for the rest (exit 1 when a required item is missing).
- `npm run check`: the fast gate (commit history rules, typecheck, lint, format check, build, tests), with no browser. Run it before each commit.
- `npm run check:all`: `npm run check`, then `npm run test:e2e`. This is the gate CI runs on Ubuntu (`.github/workflows/ci.yml`; Windows runs `npm run check`, since the page tests start the POSIX launcher `bin/mycs`; the optional `.github/workflows/macos.yml` runs `npm run check` on macOS, since the page tests do not depend on the OS; CI also installs from a fresh clone with `install.sh` or `install.ps1` on each); run it before you push a change to the studio page.
- `powershell -ExecutionPolicy Bypass -File install.ps1`: the Windows twin of `install.sh`. It runs `npm ci` and `npm run build` itself (the skill launcher needs bash; it reads `BUILD_INPUTS` from the launcher), writes a `mycs.cmd` into a user bin folder and adds that folder to the user PATH, and links the skill as a directory junction (`test/install-ps1.test.ts`, on Windows only).
- `npm test`: the tests. They build the bundle first and run it as a user would, then run `npm run test:perf`: the timed tests of `test/perf/` (the time `mycs status --json`, `--version` and the fast list commands add to a bare Node start at 10k events), alone so the other tests do not slow them, against the current `dist/`. The same project times the model of the page's Now view on 20k events (`viewer/src/now/model.perf.test.ts`). The design bar (added p50 under 60 ms, p95 under 80 ms) holds on a local run only, so `npm run check` holds it before every push; the CI runners are shared virtual machines, so every CI job (macOS, Ubuntu, Windows) runs the same tests with a wider regression limit that a lost fast path fails, in up to 3 rounds (one round that meets the limit passes; a failure lists every round).
- `npm run build`: bundles the CLI to `dist/mycs.mjs` and builds the studio page to `dist/viewer/`.
- `npm run test:e2e`: the Playwright page tests, against the current `dist/` (run `npm run build` first, or use `npm run check:all`). Run `npx playwright install chromium` once first.
- `npm run schemas`: writes `schemas/` from the zod schemas. Run it after any zod schema change.

## Skills

Repo skills live in `.agents/skills/`; `.claude/skills` links to it. They are for people and agents who change this repo and do not ship to users.

| Skill         | Use it to                                                                                                             |
| ------------- | --------------------------------------------------------------------------------------------------------------------- |
| `mycs-setup`  | Make a fresh clone or worktree ready and check it (`npm run setup`, `npm run setup:check`)                            |
| `mycs-verify` | Run the gate, then prove a change on the real path: the built CLI in a scratch project and studio home, with evidence |

## Definition of done

A change is done when `npm run check` passes locally (`npm run check:all` for a studio page change), CI is green on its pull request, the change was run on the real path (the built CLI through `bin/mycs`, as an agent would; the `mycs-verify` skill), and the pull request is merged into `main` with a merge commit (never squashed).

The macOS check on a pull request (`.github/workflows/macos.yml`) is optional, because GitHub often has no free macOS runner. When it is cancelled before its first step, ignore it: do not wait and do not run it again. When it ran and failed, fix the cause before the merge. A code change (anything but Markdown text) still needs `npm run check` to pass on a real Mac before the merge: your own Mac, or a green macOS check.

## CLI contract

### Threat model

The rules below hold for an agent that acts through the CLI and the project folder: what it runs, the files it adds, edits or replaces in the project, and the records it writes there. They do not hold for an agent that edits the tool's own files (`dist/`, the source), its temp folders (the private copies a delivery or an upload checks) or the event log by hand: a process of the same OS user that writes there can change the tool itself. The studio keeps its checks out of the project folder for that reason, and does not try to defend them further.

### Output and exit codes

A command that writes, and every `--json` read, prints one JSON line on stdout.

- Exit 0 is done.
- Exit 1 is an error with `{"error","hint"}` on stderr.
- Exit 3 is a studio rule refusal with `{"refused":true,"code","message"}` on stdout. The message names the step that unblocks it.

### Who decides (`needs_user`)

`--by user` means the agent relays the user's own answer; the CLI cannot prove who a person is. These agent-authored writes are refused with code `needs_user`:

- A change of who decides or how much may be spent: run preset and budget, `gates set`, `budget set`, resuming the user's pause, an answer at an `ask` gate.
- A review note the agent writes (`note add`). The agent answers notes with `note reply`.
- A stop (`mycs stop`). A stop is final, so the agent pauses the run and asks the user. The projection drops the other agent-authored events of this list that reach the log another way, but it always applies a `run.stop`: an agent stop in an older log keeps the run stopped.

The rule is in one place: `src/core/rules/authority.ts`, called from `writeEvent` in `src/core/writer.ts`.

### Checks and delivery (`delivery_blocked`)

- `mycs end` and `mycs run deliver.platform` are refused with code `delivery_blocked` while a check fails or did not run and the user has not accepted it at the final gate (`accept-not-run`).
- A check recorded again (same asset, kind and name, or `--id`) keeps its id, so its new verdict replaces the old one.
- Only these checks block: checks on the run (no asset), on a picked asset, on a take of a slot, on a version or on a delivered file (`deliver.platform`). They do not block when that asset is rejected. Checks on other assets (sources, probe reports, transcripts that are not picked) are information only.
- `deliver.platform` also refuses a source that is rejected or has a blocking check of its own. It puts a file in `deliver/` only when all its checks pass; else it exits 3 with `delivery_blocked`, and the file is recorded as an asset that ships nowhere.
- `deliver.file` (masters, subtitles, archives, the rights log) shares these rules and the final gate with it (`src/tools/delivery-rules.ts`).
- A delivered file is replaced only by a later version of the same deliverable that the user passed at the final gate (in the binding of the pass that covers the run), or, for the rights log, once the set of current deliveries changed (`checkRedelivery` in `src/core/rules/delivery.ts`). A name is taken by a file at the same path, and also by every current delivery of the same deliverable in another folder that serves one of the new file's platforms (`reels`, then `tiktok,reels,shorts`), so one platform never has two current files; a set that does not overlap stays free (`deliveryTarget` in `src/tools/delivery-rules.ts`). The tool runtime then moves each earlier file to `deliver/superseded/<deliverable>.<asset><ext>` (never deletes it) and records the moves as the `supersedes` list in the new file's `asset.add` (a log from before the list holds one object); the projection marks each earlier delivery `superseded`. Every other delivery to a taken name is refused with code `already_delivered`; for an overlap in another folder, the message names that folder. The rights log checks only the current deliveries and lists the superseded ones apart; the page and the wrap report show them as superseded.
- A delivery copies the file of every input asset once into the tool's own work folder, and `mycs upload` the file it sends into a private temp folder; each copy must have the hash the run recorded (`copyAssetFile` in `src/core/tools/assets.ts`). Both folders are in the system temp folder, outside the project. The copy is a copy-on-write clone where the file system has one (APFS, btrfs), else a full copy; a disk too full for it fails with exit 1, naming the space it needs and the `TMPDIR` fix. Every pass of the delivery reads only those copies (`deliveryPreflight` returns the tool input with them), and the upload sends its copy, so a file swapped or edited in the project after the check never ships. A symlink is followed and its bytes copied, so the hash covers what is read. That hash comes from the event log, not from `assets.jsonl`, which the agent can write: the first `asset.add` of an asset carries it, and the final binding keeps it (`shippingHash` in `src/core/rules/delivery.ts`; a log from before the event held a hash falls back to the record). A file replaced or edited on disk after it was recorded, or a record rewritten to match it, is refused with code `asset_changed`.
- What the user sees is what the run recorded. The page server sends a file under `/media/` only when its bytes have the hash in the event log (`recordedFileResponse` in `src/server/files.ts`: one open handle is hashed, then streamed; the preview of a ProRes file has its own `preview_hash` in `asset.add`); else it answers 409 `asset_changed`, and the final gate card says the file changed on disk. `gate open final` and a passing final answer (page or CLI) hash every file of the run and refuse with `asset_changed` on a mismatch (`checkFinalFiles` in `src/core/tools/assets.ts`), so the agent cannot show other bytes under a recorded name and put the recorded ones back after the pass. A snapshot (`mycs snapshot`, `mycs share push`, `mycs share quick`) holds the same promise for a user who reviews on a share link: `publishSnapshot` copies each media file into a private temp folder, checks the copy against the same hash (`playedFileHash`) and sends only the copy; a mismatch is refused with `asset_changed` before `run.json` is written, so the last good copy stays. `/library/media/` is a browse view and is not checked: a file reused from the library is a new asset of the run and passes the final gate again.

### Encodes and batches

- Every video encode goes through `src/tools/encode.ts`. It uses the hardware H.264 encoder, ProRes engine and decoder that `src/core/accel.ts` found and tested once per machine (cached in the studio home), else libx264, `prores_ks` and software decode. The setting `video_encoder: software` or `MYCS_HW_VIDEO=0` forces the software ones. The asset's settings record `encoder` and `decoder`.
- A step whose output only feeds a later step writes a hardware H.264 intermediate. With the setting `intermediates: prores` it writes ProRes with an H.264 preview instead (`src/tools/preview.ts`; the page and snapshots play `playablePath`), and `mycs end` removes those ProRes files (`src/core/intermediates.ts`).
- `mycs batch` runs jobs side by side as child `mycs` processes, so every rule holds per step.
- `mycs bench` writes the machine profile (`src/core/machine-profile.ts`) that sets the job limit and the analysis decode.

### Review and gates (`review_missing`, `gate_open`, `final_missing`, `final_stale`, `gate_changed`, `run_stopped`)

On a `standard` or `full` run, `gate open final` and `mycs end` are refused with code `review_missing` until a `reviewed` check exists on a picked asset, take or version that is not rejected.

While a gate in `ask` mode is open and unanswered, every step past it is refused with code `gate_open`. The rule is in one place, `src/core/rules/gate-hold.ts`, with three entry points:

- `checkEventHold`, called from `writeEvent`, so the page and the CLI share it.
- `checkToolHold`, called from the tool runtime before a tool starts and again before its first write, since a gate can open while it runs.
- `checkWrite`, called before a step copies a file.

The gate holds these steps:

- A later `stage`.
- A tool run that makes a take, a version or a delivery. That is every tool id but `speech.transcribe`, `frames.contact`, `video.probe`, `scene.detect`, `video.search`, `source.search` and `source.get` (listed by id in `INFORMING_TOOLS`), and those too with `--slot`.
- `asset add --slot` and `version add`.
- `gate open` of another gate.
- `end`, for the user too, so an ended run never keeps a gate waiting. The projection also closes a gate that a log left open at `run.end`.

A gate in `auto` mode holds nothing. Notes and their answers are never held.

When the `final` gate asks (Steer, Checkpoints), `deliver.platform`, `deliver.file` and `mycs end` are refused with code `final_missing` until the user passes it (`checkFinalGate` in `src/core/rules/delivery.ts`).

A pass of the final gate binds what the user saw. On each passing `final` answer, the projection stores the run's assets, the assets of its versions and takes, its picks, and the verdict of each check that counts (`finalBinding`; the checks of delivered files are left out). These make the pass stale:

- A later version, take or pick.
- A check verdict that changed, or a new check on what ships.
- A delivery of a file that was not a version, take or pick at the pass (its source). A file that was only in the run, such as a raw source or a transcript, is not covered.
- A delivery that reads another input (the video of subtitles) that was not in the run at the pass.

Subtitles ship as the user read them: `subtitles.make` writes the SRT or VTT file from a transcript or caption plan as a version of its own deliverable before the final gate, the gate shows its text (`TextFile` in `viewer/src/centre/GateDecision.tsx`), and `deliver.file --kind subtitles` copies that version as it is. The subtitles are bound like any version, and only their own checks (`decodes`, `spec`) count: the transcript is not picked, so its coverage check stays information only.

Then deliveries, `mycs upload` and `mycs end` are refused with code `final_stale` until the user passes the final gate again. The message lists the changes, and the page shows the final gate waiting (`finalPassChanges`). On a pass that still covers the run, the page names the files added since, which no delivery may read (`finalPassNote` in `viewer/src/model/run-view.ts`, from `addedSincePass`).

A page answer sends `seen`, the id of the last event the page showed. `resolveGate` (`src/core/actions/gate.ts`) refuses a pass of the final gate with code `gate_changed` when a version, take, pick or check verdict changed after that event (`changesAfter`), so the user answers again on the run as it is. A page pass of the final gate with no `seen` is refused with `gate_changed` too. The CLI relay (`gate resolve --by user`) sends no `seen`, by design: it has no view to name.

The agent may record any check verdict, also `pass` on a `reviewed` check or on an accepted `not_run` one: the CLI cannot tell a real run from a made-up result, so the stale pass makes the user see it.

`mycs end` checks `gate_open`, `review_missing`, `delivery_blocked`, then `final_missing` and `final_stale`.

A stop is final, and a stopped run makes no more output. These are refused with code `run_stopped`, also for the user (`checkStoppedRun` in `src/core/rules/stops.ts`, called from `writeEvent`; `checkStoppedTool`, called from the tool runtime):

- `mycs resume` and `gate open`.
- A take (`asset add --slot`), a version, a delivered file, `mycs upload`, and every tool run but the informing tools without `--slot` (as while a gate waits).
- `mycs end`. An end means the work is done and delivered, and an ended run reads as ended in the wrap and the library, which would hide the user's stop. The stop already closes the run, so `mycs stop` writes the wrap report itself; the ProRes intermediates stay.

The projection closes the open gates at `run.stop`.

### Paid calls and budget

- A paid tool run goes through `checkPaidCall` in `src/core/rules/spend.ts` (the same rule as `mycs spend reserve`). It also binds the run to the locked promise (`promise_not_locked`, `promise_mismatch`).
- A provider with no key hides its models from `mycs tools` and `mycs models`. A run with that model is exit 1, naming the variable.
- Once the provider took a paid job, any failure (a lost answer, a body that does not parse, a hung download, a full disk) settles the call at its reserved worst case with the provider's job id; it never releases it. Status polls and downloads retry network errors, 429 and 5xx until the job deadline.
- When a gate opened while a paid call ran, the output is recorded with no slot, and the call ends with `gate_open` naming the asset. `mycs asset slot` puts it in its slot after the gate.
- `mycs spend settle|release` refuses a call that a running paid tool owns (`call_owned`).
- The budget and `spend_caps` are per run.
- The settings keys `gates`, `spend_caps` and `budget_usd` are read from the home settings only. `mycs setup` writes no `budget_usd`: the agent may run it, and a budget is the user's call.

## Rules

- This repo will be public. Do not put private names, hosts, paths or client material in code, tests, fixtures or commits. Use made-up examples.
- Commit scopes and branch names use the area (`core`, `cli`, `repo`), never a task or ticket id, because the repo will be public. `npm run history` checks it (part of `npm run check` and CI).
- The repo is AGPL-3.0-only. Code may be adapted from OpenMontage (also AGPL-3.0); an adapted file starts with a comment that names the OpenMontage source path and says it was modified. Do not copy code under a licence that is not compatible with AGPL-3.0.

## Release

Every merge to `main` whose checks pass is released by CI. Nobody pushes a release tag or publishes a release by hand.

- `ci.yml`: a pull request run where every check job passed records the git tree id it tested (artifact `ci-tested-tree-<tree>`). On a push to `main`, `tested` looks for that proof for the pushed commit's tree: when a green pull request run tested the same files, the check jobs are skipped; when it cannot prove it (`main` moved, no green run, an API error), every check runs. `release-gate` needs `tested` and every check job, passes after the checks passed or were proven, and only while the tested commit is still the tip of `main`; then `release` calls `.github/workflows/release.yml` (`workflow_call` only, no trigger of its own). A `workflow_dispatch` run always runs every check.
- `scripts/tag-release.sh`: tags `v<version>` from `package.json` when that tag is free; else it bumps the patch past every taken tag in one `chore(release): v<X.Y.Z>` commit (`package.json` and `package-lock.json`). It skips an incoming `chore(release):` commit, so a release never starts another. The workflow checks that the tag, `package.json` and `package-lock.json` name the same version, then pushes `main` and the tag in one atomic push.
- A minor or major version: raise it in the pull request with `npm version <X.Y.Z> --no-git-tag-version`; the merge releases it.
- Release notes: `scripts/release-notes.mjs`, the commit subjects since the previous tag, grouped by type.
- The release is the source archive GitHub makes (mycs installs from a clone); below 1.0.0 it is a GitHub pre-release.
- The `chore(release):` push needs the deploy key that the `main` ruleset lets bypass it: secret `RELEASE_DEPLOY_KEY` of the `release` environment, which only `main` may use. Without it, a release that only adds a tag works and a version bump is refused.
- `test/release.test.ts` fails when a check job leaves the gate, a macOS runner comes back into `ci.yml`, the release workflow gets a trigger, or the scripts change behaviour.
