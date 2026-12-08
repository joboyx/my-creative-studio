# Studio links mod for Claude Code

The Claude Code mod `my-creative-studio-links` (`plugins/my-creative-studio-links/`) draws one line per project above the prompt for each studio project the session used. A live studio shows its name, its `host:port` link and the newest run, and a plain click on the name or the link opens the page. A stopped studio shows a dim row with the `mycs serve --project <dir>` that starts it, and one toast when a live studio stops. A session tracks a project from its Bash calls of the CLI (`mycs`, `my-creative-studio`, a launcher path, or a variable set to one earlier in the line), from the folder it starts in, or from `/my-creative-studio-links add <dir>`.

## Sub-features

- `track-call`: `--project <dir>`, `mycs init <dir>`, a `cd <dir>` earlier in the line, else the session folder; the folder must hold `.my-creative-studio/`.
- `track-variable`: `M=<launcher>; $M …` (also `"$M"`, `${M}`).
- `probe`: every 15 s, `serve.json` and `/api/bootstrap` with a 1 s timeout; live only when the page answers for the same folder (real paths compared, so `/tmp` and `/private/tmp` count as one).
- `band-live`, `band-stopped`, `toast-stopped`; one line per project, also in a narrow pane (the run title is cut, the link is not).
- `command`: bare (hide or show), `list`, `open <project>`, `add <dir>`, `refresh`, an unknown subcommand prints the usage.

## How to get to it (user POV)

- Install: `/plugin marketplace add joboyx/my-creative-studio`, then `/plugin install my-creative-studio-links@my-creative-studio`; or for a working copy, `claude --plugin-dir plugins/my-creative-studio-links`.
- Run any `mycs` call on a project in that session, or `/my-creative-studio-links add <dir>`.

## Driving it with drive.mjs

Preconditions:

- A fresh `up` folder, and `node $D run <dir> -- serve` started in the background, so `<dir>/project/.my-creative-studio/serve.json` exists.
- A tmux pane at a narrow width (for example 60 columns) for the band proof.

- **Live row.** In the pane, start `claude --plugin-dir plugins/my-creative-studio-links` and ask it to run one Bash line: `cd <dir>/project; M=<repo>/bin/mycs; $M status --json`. `tmux capture-pane -p` shows one line `🎬 project 127.0.0.1:<port> · run …` above the prompt.
- **Stopped row.** Stop the background `serve`. Within 15 s the line turns into the dim `🎬 project · studio stopped · start it: mycs serve --project …`.
- **Command.** `/my-creative-studio-links list` prints the project with its state; `/my-creative-studio-links add <dir>/project` on a second session tracks it by hand.
- **Unit proof.** `claude plugin test plugins/my-creative-studio-links` and `claude plugin validate plugins/my-creative-studio-links --strict`.

## Gotchas

- The engine folds the whole area above the prompt into one tree of at most half the terminal's height. A mod that loads later draws below the earlier ones, so in a short pane its row can sit under the `n more` fold. The load order follows the order of `enabledPlugins`.
- The toast lasts only a few seconds; a pane capture can miss it. The plugin tests cover it.
- A session started before the mod was installed tracks nothing until its next CLI call, or until `add`.
