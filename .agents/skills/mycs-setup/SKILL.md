---
name: mycs-setup
description: 'Bootstrap and check a contributor checkout of mycs. Use when you start in a fresh clone or worktree, or a gate step fails on a missing tool.'
---

# Set up mycs

Run `npm run setup` at the repo root. It is safe to run again: it installs only what is missing.

Done when `npm run setup:check` prints every required line with `✓` and exits 0. Each `✗` line names its fix.

## What it does

`scripts/setup.mjs` runs the same on macOS, Linux and Windows. In order:

1. Links `.claude/skills` to `.agents/skills` when it is not a folder (see **Windows**).
2. Runs `npm ci` when `npm ls --depth=0` reports missing or wrong dependencies.
3. Runs `npm run build` (always; it takes a few seconds and keeps `dist/` in step with the source).
4. Runs `npx playwright install chromium` when the Chromium build that the installed Playwright needs is absent (`--with-deps` on Linux).
5. Prints the report. It does not install system tools; it prints their install command.

The report goes to stdout and the step output to stderr. Add `--json` for one JSON array (`id`, `ok`, `required`, `found`, `fix`). Exit 0 when every required item is ready, 1 when one is not, 2 on an unknown option.

| Check         | Needs                                               | Required                    |
| ------------- | --------------------------------------------------- | --------------------------- |
| `node`        | Node 22.12 or later                                 | yes                         |
| `skills-link` | `.claude/skills` resolves to a folder               | yes                         |
| `deps`        | `node_modules` matches `package.json`               | yes                         |
| `build`       | `dist/mycs.mjs` and `dist/viewer/index.html`        | yes                         |
| `chromium`    | Playwright Chromium, for `npm run test:e2e`         | yes                         |
| `ffmpeg`      | `ffmpeg` and `ffprobe` on PATH, for the clip tools  | yes                         |
| `uv`          | `uv` on PATH, for the speech-to-text Python helpers | no (`!` line, exit stays 0) |

## Not `mycs doctor`

`npm run setup:check` checks this contributor checkout. `mycs doctor` and `mycs setup` check an end user's machine and studio home (settings, hooks, provider keys). Use `mycs doctor` only to prove the doctor feature itself, with a scratch studio home (see the `mycs-verify` skill).

## Windows

A Windows checkout without symlink support writes `.claude/skills` as a text file, so Claude Code finds no repo skills. `npm run setup` replaces it with a directory junction (no admin rights needed). After that, `git status` can show `.claude/skills` as changed; do not commit that change.

## Learned gotchas

When a step in this skill fails or misleads and you verify the fix in the same session, add one dated line here: the symptom, then the fix. When gotchas collect around one cause, fix the cause in the tool and delete them.
