# Repository guide

This repo is the my-creative-studio agent skill and its Node CLI (`my-creative-studio`, short name `mycs`).

## Layout

- `src/cli/`: the CLI (commander): `main.ts` registers the commands; one module per command in `src/cli/commands/` (each exports a `register…(program)` function); `context.ts` owns the global `--project` and `--run` options and resolves the project, settings, run and hooks (a command never declares its own); `output.ts` holds the JSON output and exit-code contract.
- `src/core/`: the run format and its rules, with no CLI code: zod schemas (`schema/`), the event log and its lock, the projection of events into a run state, the gate, spend, stop and delivery rules (`rules/`), settings, hooks and the doctor checks. `writer.ts` is the one writer of user and agent events (authority rule, hook start); `actions/` holds the user actions the CLI and the page share (gate answers, run controls, review notes); `review.ts` holds the review room rules (check diff between versions, promise against delivered); `tools/` is the tool runtime (places a tool's output under `assets/<capability>/`, writes its asset record, `asset.add` and checks); `pure.ts` is the browser-safe part, the only core entry the page may import.
- `src/server/`: the studio page server (Hono) that `mycs serve` starts: the page API, the event stream (`tail.ts` follows the logs), the media files of asset records, the browser guard and the CSP (`app.ts`), and `serve.json` (`start.ts`). Page actions call `src/core/actions/` with `by: 'user'`.
- `src/tools/`: the local tools that `mycs run <tool>` starts, such as ffmpeg cuts and captions; `index.ts` maps each tool id to its implementation. `motion/` holds motion from code: the Remotion cache that `mycs motion install` fills on demand (`cache.ts`; Remotion is never a dependency of the CLI), `motion.preview` (an esbuild bundle of the agent's composition with the Remotion Player, which the page plays in a sandboxed frame from `/motion/:run/:asset`) and `motion.render` (Remotion bundle and render, then the checks). Tests register a fake tool only in the test bundle `dist/test/mycs.mjs` (`test/fixtures/fake-tool/`).
- `viewer/`: the studio page front end (React, Vite, Tailwind, shadcn/ui, TanStack Router). `npm run build` writes it to `dist/viewer/`. It imports core code only through `src/core/pure.ts`.
- `data/`: static data files that the tools and workflows read. `fonts/` holds the OFL caption fonts (source in its README); `tools/` holds one registry entry `<id>.json` per tool, compiled into the CLI by the build; `checks/` holds the check profiles (thresholds such as `social-9x16.json`), which the settings key `checks` can override; `platforms.json` holds the upload presets of `deliver.platform`; `motion/scaffold/` is the Remotion project that `mycs motion init` copies; more is added by later work.
- `python/`: Python helpers that the tools start through `uv` (no global installs), such as speech-to-text (`transcribe.py`).
- `SKILL.md`: the skill that ships to users: the run loop, the CLI contract and the refusal codes, for the agent that runs a job. `techniques/` holds technique notes it links (`remotion.md`: how to write motion code). `test/skill-docs.test.ts` checks every `mycs` command in it, in `workflows/*.md`, `techniques/*.md` and in `README.md` against the built CLI's `--help`, so a flag change fails the tests until the docs follow.
- `workflows/`: workflow definitions, one Markdown file per job (`clips.md`): a header (`name`, `layout`, gates, tools) and the steps with their exact commands. The file name is the `--workflow` name; `mycs serve` sends each header's `layout` to the page (`/api/bootstrap`), and a file with the same name in the studio home's `workflows/` replaces the shipped one.
- `e2e/`: Playwright tests of the studio page, at a phone and a desktop size (`npm run test:e2e`), against a recorded clips run (`e2e/fixtures/clips-run/`, made by `e2e/fixtures/record.mjs`) served by the built CLI; they include the performance budgets.
- `evals/`: behaviour evals of the skill, one folder per job: `task.md` (the user's request, word for word), `fetch.sh` (gets the source: downloads it once to the ignored `evals/.cache/` and checks its sha256, or makes it with ffmpeg; media is never committed), `check.sh` (passes only on what a user can see: delivered files and their checks, gate answers by the user, the run ended), and for page jobs `answer-gates.mjs` (Playwright answers the gates on the studio page as the user). `evals/run.sh <job>` runs one with a fresh agent (`MYCS_EVAL_AGENT`); `--project <dir>` only checks a finished run. `lib/check.mjs` holds the shared checks.
- `schemas/`: JSON Schema files generated from the zod schemas. Do not edit them by hand.
- `bin/`: launchers (`mycs`, `my-creative-studio`, and `.cmd` versions for Windows). They check for Node 22.12 or later and run `dist/mycs.mjs`.
- `dist/`: build output: the CLI bundle `mycs.mjs` and the studio page in `viewer/`. Not committed.

## Commands

- `npm run setup`: makes a fresh clone or worktree ready (`npm ci`, build, Playwright Chromium, the `.claude/skills` link); safe to run again. `npm run setup:check` only reports what is ready and the fix for the rest (exit 1 when a required item is missing).
- `npm run check`: the full gate (commit history rules, typecheck, lint, format check, build, tests). Run it before you push.
- `npm test`: the tests. They build the bundle first and run it as a user would.
- `npm run build`: bundles the CLI to `dist/mycs.mjs` and builds the studio page to `dist/viewer/`.
- `npm run test:e2e`: the Playwright page tests (not part of `npm run check` yet; CI runs them). Run `npx playwright install chromium` once first.
- `npm run schemas`: writes `schemas/` from the zod schemas. Run it after any zod schema change.

## Skills

Repo skills live in `.agents/skills/`; `.claude/skills` links to it. They are for people and agents who change this repo and do not ship to users.

| Skill         | Use it to                                                                                                             |
| ------------- | --------------------------------------------------------------------------------------------------------------------- |
| `mycs-setup`  | Make a fresh clone or worktree ready and check it (`npm run setup`, `npm run setup:check`)                            |
| `mycs-verify` | Run the gate, then prove a change on the real path: the built CLI in a scratch project and studio home, with evidence |

## Definition of done

A change is done when `npm run check` passes locally, CI is green on its pull request, the change was run on the real path (the built CLI through `bin/mycs`, as an agent would; the `mycs-verify` skill), and the pull request is merged into `main` with a merge commit (never squashed).

## CLI contract

A command that writes, and every `--json` read, prints one JSON line on stdout. Exit 0 is done; exit 1 is an error with `{"error","hint"}` on stderr; exit 3 is a studio rule refusal with `{"refused":true,"code","message"}` on stdout, and the message names the step that unblocks it.

`--by user` means the agent relays the user's own answer; the CLI cannot prove who a person is. An agent-authored change of who decides or how much may be spent (run preset and budget, `gates set`, `budget set`, resuming the user's pause, an answer at an `ask` gate), and a review note the agent writes (`note add`; the agent answers notes with `note reply`), is refused with code `needs_user`, in one place: `src/core/rules/authority.ts`, called from `writeEvent` in `src/core/writer.ts`. `mycs end` and `mycs run deliver.platform` are refused with code `delivery_blocked` while a check fails or did not run and the user has not accepted it at the final gate (`accept-not-run`); a check recorded again (same asset, kind and name, or `--id`) keeps its id, so its new verdict replaces the old one. Only checks on the run (no asset), on a picked asset, on a take of a slot, on a version or on a delivered file (`deliver.platform`) block, and not when that asset is rejected; checks on other assets (sources, probe reports, transcripts that are not picked) are information only. `deliver.platform` also refuses a source that is rejected or has a blocking check of its own, and puts a file in `deliver/` only when all its checks pass (else exit 3 `delivery_blocked`, the file recorded as an asset that ships nowhere). On a `standard` or `full` run, `gate open final` and `mycs end` are refused with code `review_missing` until a `reviewed` check exists on a picked asset, take or version that is not rejected. While a gate in `ask` mode is open and unanswered, every step past it is refused with code `gate_open`, in one place: `src/core/rules/gate-hold.ts` (`checkEventHold` from `writeEvent`, so the page and the CLI share it; `checkToolHold` from the tool runtime before a tool starts and again before its first write, since a gate can open while it runs; `checkWrite` before a step copies a file). Held: a later `stage`, a tool run that makes a take, a version or a delivery (every tool id but `speech.transcribe`, `frames.contact` and `video.probe`, listed by id in `INFORMING_TOOLS`, and those too with `--slot`), `asset add --slot`, `version add`, `gate open` of another gate, and `end` (for the user too, so an ended run never keeps a gate waiting; the projection also closes a gate that a log left open at `run.end`). A gate in `auto` mode holds nothing; notes and their answers are never held. When the `final` gate asks (Steer, Checkpoints), `deliver.platform` and `mycs end` are refused with code `final_missing` until the user passes it (`checkFinalGate` in `src/core/rules/delivery.ts`). `mycs end` checks `gate_open`, `review_missing`, `delivery_blocked`, then `final_missing`. The settings keys `gates`, `spend_caps` and `budget_usd` are read from the home settings only; `mycs setup` writes no `budget_usd` (the agent may run it, and a budget is the user's call).

## Rules

- This repo will be public. Do not put private names, hosts, paths or client material in code, tests, fixtures or commits. Use made-up examples.
- Commit scopes and branch names use the area (`core`, `cli`, `repo`), never a task or ticket id, because the repo will be public. `npm run history` checks it (part of `npm run check` and CI).
- The repo is AGPL-3.0-only. Code may be adapted from OpenMontage (also AGPL-3.0); an adapted file starts with a comment that names the OpenMontage source path and says it was modified. Do not copy code under a licence that is not compatible with AGPL-3.0.
