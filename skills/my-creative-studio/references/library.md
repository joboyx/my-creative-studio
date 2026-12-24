# The library: earlier runs and their files

The rules and the refusal codes of [SKILL.md](../SKILL.md) hold here too.

`mycs library list --json` lists the runs of every project the user's studio home knows (each `mycs init` adds its folder; `mycs library add <dir>` adds an older one), newest first, with their state, delivered files, poster and rights. Filter with `--search`, `--workflow`, `--state`, `--since`, `--until` and `--ai-made yes|no`. The studio page has the same list (Library in the top bar).

To use a file of an earlier run in the current run, run `mycs library reuse <asset_id> --from <project dir>`. It copies the file under `assets/library/` with no cost and with the rights of the media it was made from, as the rights log of its project reads them (licence, origin, author, credit line, people, AI-made), and prints the new `asset_id`; use that id from then on. Tell the user which file you reused and its licence. A run that ended or stopped takes no new file (`run_closed`).
