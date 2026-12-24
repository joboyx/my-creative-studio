# Share the run

Only when the user asks. The rules and the refusal codes of [SKILL.md](../SKILL.md) hold here too.

A snapshot is a read-only copy of the run page: the page, `run.json` and the media. It needs no studio server and has no answer buttons. Prompts, costs, local file paths and motion preview bundles stay out unless the user asks for them (`--include-internals`); a snapshot shows the render of a motion preview instead. The files of the sources stay out too (a long talk would go with every push); add `--include-sources` only when the user asks. Each snapshot and push is checked for the words in the user's `share.private_terms`.

- **Dailies** (a folder or a zip for the user): `mycs snapshot`, or `mycs snapshot --zip`. It prints `{"dir"}` (and `"zip"`). The folder opens from a web address, not as a file; `mycs share quick --tunnel none` serves it on this computer.
- **Share link** (the user set up `share` in their home settings): `mycs share push` prints `{"url","expires_at"}`; give the user the `url`. A link lives 30 days. To keep it up to date while the run goes on, start `mycs share push --follow` as a background command, as for `mycs serve`: it pushes each change (at most every 30 s, at once on gates, versions and stage ends) and stops after the run ends. `mycs share pause` and `mycs share resume` hold it and let it go on, when the user asks.
- **Quick share** (no share target, or the user wants a link now): start `mycs share quick` as a background command. It serves the snapshot from this computer through a tunnel (cloudflared or Tailscale Funnel) and prints `{"url"}`. The link works only while it runs and the computer is on. Stop it when the user is done.
- **Upkeep:** `mycs share doctor` checks the target (an upload, a public fetch, a delete) and lists the tunnels; show the user each `fix`. `mycs share prune` removes the expired links.

Never write share settings or keys yourself: `share` is read only from the user's home settings, and S3 keys only from `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` in the environment or from the user's `keys_command`.
