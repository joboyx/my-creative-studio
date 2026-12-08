# mycs verification map

The maintained source for proving the user-facing behavior of mycs. Read this index, then use the matching feature file as the recipe. A change to a verb, a flag, an output shape or a refusal code updates its feature file in the same change.

## Baseline preconditions

- `npm run check` passed on the current checkout (it builds `dist/`).
- `D=.agents/skills/mycs-verify/scripts/drive.mjs`, run from the repo root.
- `node $D up --name <feature>` printed a `dir`, and `node $D doctor <dir>` is ok.
- The scratch home holds the starter settings from `mycs setup --yes` (preset `checkpoints`, no budget) plus `budget_usd: 10`, which `up` sets as the scratch user's standing budget.
- Never drive the real studio home or a project you did not make with `up`.

## Driving conventions

- Every command below runs as `node $D run <dir> -- <arguments>`; the map writes only `<arguments>` after `mycs`.
- Read the JSON line on stdout and the exit code after each command before the next one.
- `--by user` relays a user's answer. In a proof, use it only for a step that stands for the user; prove the agent path (no `--by user`) too when the feature has an authority rule.
- Use the ids that a command prints (the run id, the `call` id from `spend reserve`); do not guess them.

## Proof and skip reporting

- CLI proof is the command, its stdout, its stderr and its exit code (`evidence/transcript.jsonl`).
- Write proof adds the new line in `evidence/events.jsonl` (`node $D capture <dir>`) and a second read (`status --json`).
- Report each feature ID and entry point you drove. Report a path you could not reach with the command you tried and the unmet precondition.

## Feature entry contract

Each feature file has an H1 title, one paragraph on the user-visible behavior, then four H2 sections in this order: `Sub-features`, `How to get to it (user POV)`, `Driving it with drive.mjs`, `Gotchas`.

## Features

- [Setup and doctor](./setup-and-doctor.md): the end user's machine check and starter settings.
- [Projects and runs](./runs.md): init, run start, stages, feed, blocks, promise lock, pause, resume, stop, end.
- [Gates](./gates.md): gate presets, open, wait, resolve, the `needs_user` rule, the `gate_open` hold while a gate waits, and the `final_missing` rule before delivery and the end.
- [Spend](./spend.md): reserve, settle, release, budget and the over-budget pause.
- [Status and the event log](./status-and-events.md): `status`, `status --json` and `events.jsonl`.
- [Assets and checks](./assets-and-checks.md): asset add and status, check record, version add, and the `review_missing` rule at the final gate.
- [Studio page](./studio-page.md): `mycs serve`, the page API, event stream, media and browser guard, and the page shell (gate answers, run controls, replay, since bar, keys), and the centre (blocks in document mode, the batch board in media mode, the delivery table), and the Playwright page tests with the performance budgets (`npm run test:e2e`).
- [Clip tools](./clip-tools.md): the tool runtime, `mycs tools`, the `mycs run <tool>` contract, and the shipped tools: the ffmpeg tools `video.cut`, `video.probe` and `frames.contact` with their measured checks, `speech.transcribe`, the captions (`captions.make`, `captions.burn`) and `deliver.platform`.
- [Motion from code](./motion.md): the Remotion cache (`motion install`, doctor), `motion init`, `motion.preview` with the live preview in the review room, and `motion.render` with its checks.
- [3D scenes and talking heads](./scene3d.md): Blender discovery and the doctor line, `scene3d.build`, `scene3d.render`, `scene3d.still` with the fake Blender, the lazy 3D view on the page, and the checks of `avatar.generate` and `video.lipsync`.
- [Snapshots and sharing](./sharing.md): `mycs snapshot` (Dailies), `mycs share push` to the `dir`, `command` and `s3` targets with follow mode, `share quick` through a tunnel, pause, resume, prune and doctor, the `private_term` and `share_paused` refusals, and the page in snapshot mode.
- [Skill and workflows](./skill-and-workflows.md): the shipped `skills/my-creative-studio/SKILL.md` and its launcher, `workflows/clips.md`, the workflow layouts in `/api/bootstrap`, the `Flow:` help, and a cold clips run from `doctor` to `end`.
- [Studio links mod](./studio-links-mod.md): the `my-creative-studio-links` band of the studio pages a session used, its probe, the stop toast, the click that opens the page and `/my-creative-studio-links`.
- [Multi-surface journeys](./multi-surface-journeys.md): a full job across the features; a full sweep ends here.
