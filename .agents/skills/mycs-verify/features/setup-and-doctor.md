# Setup and doctor

`mycs setup` and `mycs doctor` check an end user's machine for the studio: Node, ffmpeg, ffprobe, uv, hardware encoders, the studio home, the settings, hooks and provider keys (set or unset, never a value). `mycs setup` also writes a starter home `settings.json` when there is none.

## Sub-features

- `doctor-text` prints one line per check, with the fix under each line that is not ok.
- `doctor-json` prints the checks as one JSON array.
- `setup-write` writes the starter settings with `--yes` and never changes an existing file.
- `setup-json` prints `{home, settings_path, written, missing}`.
- `setup-no-budget`: the starter settings hold no `budget_usd` (the agent may run setup; a budget is the user's call), so a standard `run start` without `--budget` exits 1 `no budget` and the agent asks the user.

## How to get to it (user POV)

- Run `mycs doctor` or `mycs doctor --json`.
- Run `mycs setup` (asks before it writes in a terminal), `mycs setup --yes`, or `mycs setup --json --yes`.

## Driving it with drive.mjs

Preconditions:

- A fresh `up` folder. `up` already ran `setup --yes`, so `home/settings.json` exists (with the `budget_usd: 10` that `up` adds as the scratch user).

- **Doctor JSON.** Run `doctor --json`. Stdout is an array with the ids `node`, `ffmpeg`, `ffprobe`, `uv`, `hardware-encoders`, `home`, `settings`, `hooks`, `provider-keys`, `keys-command`. Exit 0 when no required check is `missing`, else 1 with `{"error":"missing: …"}` on stderr.
- **Doctor text.** Run `doctor`. Each line starts with `✓`, `✗` or `!`; a line that is not ok has a `fix:` line under it.
- **Setup keeps settings.** Run `setup --json --yes`. Stdout has `"written":false` and the `settings_path` inside the scratch `home/`.
- **Setup writes settings.** To prove the first write, make a second `up` folder, remove its `home/settings.json` by hand, then run `setup --json --yes`. Stdout has `"written":true`, and the file exists again with no `budget_usd` key.
- **No budget.** In that folder, run `run start --title "No budget" --size standard`: exit 1, `{"error":"no budget: …","hint":"ask the user for a budget, then pass --budget <usd> --by user with their answer; …"}`.

## Gotchas

- This is not `npm run setup:check`: that one checks a contributor checkout (see the `mycs-setup` skill).
- On a machine without ffmpeg, `doctor` and `setup` exit 1 by design. Assert the `missing` list, not exit 0.
- Without `MY_CREATIVE_STUDIO_HOME`, the doctor reads the real home (`~/.config/my-creative-studio`, or `%APPDATA%\my-creative-studio` on Windows). Always drive through `drive.mjs run`, which sets it.
