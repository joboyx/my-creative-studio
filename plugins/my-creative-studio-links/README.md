# my-creative-studio-links

A Claude Code mod that draws a band above the prompt with the studio page link of each my-creative-studio project that this session used.

- **Tracking.** A Bash call of the CLI (`mycs`, `my-creative-studio`, a launcher path such as `…/bin/mycs`, or a variable set to one earlier in the same line, as in `M=…/scripts/mycs; $M status`) tracks the project it works on: `--project <dir>`, `mycs init <dir>`, a `cd <dir>` earlier in the line, else the session folder. A folder counts only when it holds `.my-creative-studio/`, as for the CLI. A session that starts inside a project tracks it too. Projects of other sessions never show.
- **Band.** A live studio shows one line, `🎬 <project> <host:port> · run <id> · <title>`, also in a narrow pane (the run title is cut first); a plain click on the name or the link opens the page in the host browser (`open` on macOS, else `$BROWSER`, else `xdg-open`). A stopped studio shows a dim row with the `mycs serve --project <dir>` that starts it, and one toast when a live studio stops.
- **Probe.** Every 15 s the mod reads `.my-creative-studio/serve.json` of each tracked project and asks its `/api/bootstrap` (1 s timeout). The studio is live only when the page answers for that project. With no tracked project it reads nothing.

## Command

| Command                                    | What it does                                              |
| ------------------------------------------ | --------------------------------------------------------- |
| `/my-creative-studio-links`                | Hide or show the band                                     |
| `/my-creative-studio-links list`           | Print each tracked project with its live URL or `stopped` |
| `/my-creative-studio-links refresh`        | Probe every tracked project now                           |
| `/my-creative-studio-links open <project>` | Open a live project (name or folder name) in the browser  |
| `/my-creative-studio-links add <dir>`      | Track a project by hand, such as one served elsewhere     |

## Install

Inside Claude Code:

```text
/plugin marketplace add joboyx/my-creative-studio
/plugin install my-creative-studio-links@my-creative-studio
```

## Develop

```bash
claude plugin validate plugins/my-creative-studio-links --strict
claude plugin test plugins/my-creative-studio-links
claude --plugin-dir plugins/my-creative-studio-links   # one session with the working copy
```

`npm run check` does not run these tests. Bump `version` in `.claude-plugin/plugin.json` with every change: installs update only on a new version. The engine writes `.claude-plugin/types/` and a `tsconfig.json` when it loads the mod; they are not committed.
