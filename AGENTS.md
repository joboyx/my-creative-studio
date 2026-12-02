# Repository guide

This repo is the my-creative-studio agent skill and its Node CLI (`my-creative-studio`, short name `mycs`).

## Layout

- `src/cli/`: the CLI (commander): `main.ts` registers the commands; one module per command in `src/cli/commands/` (each exports a `register…(program)` function); `context.ts` owns the global `--project` and `--run` options and resolves the project, settings, run and hooks (a command never declares its own); `output.ts` holds the JSON output and exit-code contract.
- `src/core/`: the run format and the rules (added by later work).
- `src/server/`: the studio page server (added by later work).
- `viewer/`: the studio page front end (added later).
- `bin/`: launchers (`mycs`, `my-creative-studio`, and `.cmd` versions for Windows). They check for Node 22.12 or later and run `dist/mycs.mjs`.
- `dist/`: build output, one bundled file. Not committed.

## Commands

- `npm run check`: the full gate (typecheck, lint, format check, build, tests). Run it before you push.
- `npm test`: the tests. They build the bundle first and run it as a user would.
- `npm run build`: bundles the CLI to `dist/mycs.mjs`.

## Rules

- This repo will be public. Do not put private names, hosts, paths or client material in code, tests, fixtures or commits. Use made-up examples.
- Do not copy code from AGPL-licensed projects. Write features from behaviour specs.
