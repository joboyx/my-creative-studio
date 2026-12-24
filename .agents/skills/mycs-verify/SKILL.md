---
name: mycs-verify
description: 'Drive mycs (the CLI, later the studio page and clip tools) the way a user does and capture proof. Use when verifying a change to mycs behavior.'
---

# Verify mycs

A change is proven when the gate passes **and** the changed feature ran on the real path: the built CLI through `bin/mycs`, in a scratch project with a scratch studio home, with the trigger and the end state kept as evidence. A green unit test or an exit code alone is not proof.

## 1. Gate

```sh
npm run check; echo "exit=$?"
```

Exit 0 is required. `npm run check` also builds `dist/`, so the drive below runs the current source. For a studio page change, run `npm run check:all` instead (the gate plus the Playwright page tests, the same gate CI runs). When the gate fails on a missing tool, run the `mycs-setup` skill. Never skip or loosen a gate step to get green.

## 2. Launch

The CLI is short-lived: there is no server to keep alive. `drive.mjs` (in this skill's `scripts/`) makes one scratch folder per proof run and runs every command there.

```sh
D=.agents/skills/mycs-verify/scripts/drive.mjs
node $D up --name <feature>    # prints {"dir","home","project","evidence"}
```

`up` makes `<tmp>/mycs-verify/<feature>-<time>/` (`<tmp>` is the system temp folder), runs `mycs setup --yes` with `MY_CREATIVE_STUDIO_HOME` set to its `home/` (starter settings: preset `checkpoints`, no budget), sets `budget_usd` to 10 in that file as the scratch user's own standing budget (so the gates ask; pass `--budget 0 --by user` for a free job), and `mycs init` in its `project/`. It never reads or writes the real studio home. Two runs never share a folder, so parallel proofs are safe.

## 3. Doctor and capabilities

Run before the first drive and whenever a result looks wrong. A failed check fails closed: do not drive.

```sh
node $D doctor <dir>    # {"ok","checks":{"ours","built","fresh","project"},"fix":[…]}; exit 1 when not ok
```

| Capability  | Available when                                                                 | Needed by               |
| ----------- | ------------------------------------------------------------------------------ | ----------------------- |
| bring up    | `node $D up` prints a `dir`                                                    | every proof             |
| drive       | `doctor` is ok (`dist/mycs.mjs` built and newer than `src/` and `viewer/src/`) | every proof             |
| inspect     | `node $D capture <dir>` copies `events.jsonl`                                  | every proof that writes |
| serve       | `node $D serve <dir>` prints a `url` (`http`, `stream`, `serve-stop` drive it) | studio page proofs      |
| screenshot  | `npm run setup:check` shows `✓ chromium`                                       | studio page UI proofs   |
| page tests  | `✓ chromium`, `✓ ffmpeg` and a fresh `npm run build`; `npm run test:e2e`       | studio page changes     |
| media tools | `npm run setup:check` shows `✓ ffmpeg` and `✓ ffprobe`                         | clip tool proofs        |
| cleanup     | `node $D down <dir>`                                                           | every proof             |

Print this table with each value filled in (available or missing) before a proof run. A missing capability that the proof needs stops the run: report it, do not fall back to a weaker proof. Unattended workers check the same list with `npm run setup:check` (Node, deps, build, Chromium, ffmpeg, ffprobe).

## 4. Drive

One action at a time: run one command, read its JSON and exit code, then run the next.

```sh
node $D run <dir> -- <mycs arguments>    # e.g. node $D run <dir> -- status --json
```

`run` starts `bin/mycs` in `project/` with the scratch home, prints the command's stdout and stderr, exits with its exit code, and appends `{"at","command","exit","stdout","stderr"}` to `evidence/transcript.jsonl`. On Windows it runs `dist/mycs.mjs` under Node instead of `bin\mycs.cmd`; prove a launcher change there by hand with `bin\mycs.cmd --version`.

The recipes per feature are in [features/README.md](features/README.md). Read the index, then the file for the feature you changed. `mycs wait` returns at once when the gate is resolved and otherwise blocks up to `--timeout` seconds (default 50): pass `--timeout 1` to read the waiting state, never `sleep`.

## 5. Evidence

- Keep the trigger and the end state: `evidence/transcript.jsonl` holds each command, its output and its exit code. For a command that writes, also run `node $D capture <dir>` and show the new line in `evidence/events.jsonl` (the side effect), and a second read (`status --json`) that shows the new state.
- A refusal is proof only with its code: exit 3 and `{"refused":true,"code":…}` on stdout.
- Drive the user path (the CLI verbs a user or agent runs). Do not write `events.jsonl` by hand to make a state; reach it with commands.
- Report each feature ID and entry point you drove, and each one you did not, with the reason. A path you skipped is not verified through another one.

## 6. Cleanup

```sh
node $D down <dir>    # removes home/ and project/; evidence/ stays
```

`down` removes only a folder that `up` made (it holds a `.mycs-verify` marker). Give the `evidence/` path in your report.

## Learned gotchas

When a step in this skill fails or misleads and you verify the fix in the same session, add one dated line here: the symptom, then the fix. When gotchas collect around one cause, fix the cause in the tool and delete them.
