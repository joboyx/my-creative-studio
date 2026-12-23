# Contributing

Thank you for your help. Please read the [Code of Conduct](CODE_OF_CONDUCT.md) first. For a security problem, follow [SECURITY.md](SECURITY.md) and do not open a public issue.

## Set up

You need Node.js 22.12 or later (`.nvmrc`), ffmpeg and ffprobe on your PATH, and [uv](https://docs.astral.sh/uv/) for the Python helpers.

```sh
git clone https://github.com/joboyx/my-creative-studio.git
cd my-creative-studio
npm run setup
```

`npm run setup` installs the dependencies, builds the CLI and the studio page, installs Playwright Chromium and links the repo skills. It is safe to run again. `npm run setup:check` only reports what is ready, and the fix for the rest.

## Scripts

| Command             | What it does                                                                                                    |
| ------------------- | --------------------------------------------------------------------------------------------------------------- |
| `npm run check`     | The fast gate: commit history rules, typecheck, lint, format check, build and tests. Run it before each commit. |
| `npm run check:all` | `npm run check`, then the Playwright page tests. CI runs it on Ubuntu; Windows and macOS run `npm run check`.   |
| `npm run build`     | Builds the CLI to `dist/mycs.mjs` and the studio page to `dist/viewer/`.                                        |
| `npm test`          | The unit, CLI and timing tests, against the built bundle.                                                       |
| `npm run test:e2e`  | The Playwright page tests, against the current `dist/`.                                                         |
| `npm run format`    | Formats every file with Prettier.                                                                               |
| `npm run schemas`   | Writes `schemas/` from the zod schemas. Run it after a schema change.                                           |
| `npm run icons`     | Writes the icon PNG files and the favicons from `docs/images/icon.svg`.                                         |

## Code layout

| Path                         | Purpose                                                                  |
| ---------------------------- | ------------------------------------------------------------------------ |
| `src/cli/`                   | The `mycs` CLI: one module per command.                                  |
| `src/core/`                  | The run format and its rules (gates, spend, delivery), with no CLI code. |
| `src/server/`                | The studio page server that `mycs serve` starts.                         |
| `src/tools/`                 | The tools that `mycs run <tool>` starts.                                 |
| `viewer/`                    | The studio page (React and Vite).                                        |
| `skills/my-creative-studio/` | The agent skill that ships to users, and its launcher.                   |
| `workflows/`, `craft/`       | The shipped workflow templates and craft notes.                          |
| `data/`, `python/`, `swift/` | Tool registry entries, check profiles, fonts and helper programs.        |
| `test/`, `e2e/`, `evals/`    | Unit and CLI tests, page tests, and behavior evals of the skill.         |

[AGENTS.md](AGENTS.md) describes each folder in full, and the rules of the CLI contract.

## Pull requests

- Branch from `main` and open the pull request into `main`.
- Use [Conventional Commits](https://www.conventionalcommits.org/) with a scope that names the area, for example `fix(core): <change>`. The types are `feat`, `fix`, `docs`, `style`, `refactor`, `test` and `chore`. Do not put an issue or ticket id in a scope or a branch name. `npm run history` checks this.
- Run `npm run check` before you push, and `npm run check:all` for a change to the studio page.
- The Linux and Windows checks must pass. The macOS check is optional, because GitHub often has no free macOS runner: a cancelled one blocks nothing. A code change still needs `npm run check` to pass on a real Mac before the merge; when you have none, say so in the pull request and a maintainer runs it.
- Add or update tests for changed behavior, and update `README.md` and the skill when a command or flag changes. A test fails when a `mycs` command in the docs does not match the CLI.
- Use made-up names and data in examples, tests and fixtures.
- Describe what changed and how you tested it.

Pull requests merge with a merge commit. They are never squashed.

## License

By contributing, you agree that your contribution is licensed under the [AGPL-3.0](LICENSE), the license of this project.
