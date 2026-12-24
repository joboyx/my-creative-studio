# Snapshots and sharing

A snapshot is a read-only copy of a run page (the built page, `run.json` and the media named by their content hash) that opens from any static web host with no studio server. `mycs snapshot` writes it as Dailies (a folder, and a zip with `--zip`); `mycs share push` puts it on a share link at the target of the home settings (`dir`, `command` or `s3`), and `--follow` keeps the link up to date; `mycs share quick` serves it through a tunnel. Internals (prompts, costs, local paths) stay out unless `--include-internals`; the files of sources (brought in with `asset add`, not a take or a version) stay out unless `--include-sources`, listed in `snapshot.left_out` and shown as "Not in this snapshot"; every snapshot and push is checked against `share.private_terms` first, so a refusal leaves the last good copy.

## Sub-features

- `snapshot` writes the folder; `snapshot-zip` adds the zip; `snapshot-internals` keeps the internals.
- `share-push-dir`, `share-push-command`, `share-push-s3` push to each target; a second push sends only `index.html` and `run.json` when no media changed.
- `share-follow` pushes each change: at once on `gate.open`, `gate.resolve`, `version.add`, `stage.enter`, `run.stop`, `run.end`; else at most every 30 s. It exits after the push that follows `run.end`.
- `share-pause` and `share-resume` hold a follower and let it go on.
- `share-quick` serves the snapshot (GET and HEAD only) on a local address, through cloudflared or Tailscale Funnel, or with `--tunnel none` locally.
- `share-prune` removes expired links; `share-doctor` checks the target round trip and lists the tunnels.
- Refusals: `private_term` and `share_paused` (exit 3). Errors (exit 1): no target set up, missing S3 keys, a failed target command, a failed `keys_command`.
- S3 keys: the environment first, then `keys_command` of the home settings (`NAME=value` lines; `MYCS_KEY_NAMES` names the keys asked for); a project `keys_command` is ignored with a warning.
- The page in snapshot mode: the "Read-only snapshot · updated <time>" mark, a gate with no answer buttons, no Pause or Stop, no spend meter without internals; it reads `run.json` every 15 s and on focus.

## How to get to it (user POV)

- Set `share` in the home `settings.json` (for a proof: `{"target":"dir","path":"<dir>/public","private_terms":["Zebra Holdings"]}`).
- `mycs snapshot [--zip] [--out <dir>]`, `mycs share push [--target <t>] [--follow]`, `mycs share quick [--tunnel none]`, `mycs share pause|resume|prune|doctor`.
- Open the printed link (or `<dir>/public/<share>/index.html` through any static server) at phone size.

## Driving it with drive.mjs

Preconditions:

- A fresh `up` folder with `run start --title "Share proof" --size quick`, one `asset add` of a small media file and one `say`.
- The `share` key written into `<dir>/home/settings.json` (the scratch home), never the real home.

- **Snapshot.** Run `snapshot --zip`. Exit 0, `{"run","dir","zip","bytes","files","media","sources_left_out","previews_left_out","missing":[],"internals":false}`; the source's file is not under `media/` (run again with `--include-sources`: it is). A motion preview bundle (`motion.preview`, a `.js` file) is never under `media/` without `--include-internals`; its id is in `snapshot.left_out`, and the page shows the render that follows it. `jq '.events[].type' <dir>/run.json` lists the run's events with no `spend.*`, `budget.set` or `share.push`; no text holds the project path. No `work.start` has an `owner`, and work that is still open is left out, so the shared page never says that something runs now. The `work.end` of a tool that failed has no `reason` (with `--include-internals` it has).
- **Push.** Run `share push`. Exit 0, `{"share","url","location","expires_at","pushed"}`; run it again: `"pushed":2`. `node $D capture <dir>`: one `share.push` event, only on the first push.
- **Private term.** Run `say "for zebra holdings"`, then `share push`. Exit 3, `{"refused":true,"code":"private_term","message":"… share.private_terms[0] at run.json events[N] (say ev_…) …"}`; the target's `run.json` is unchanged and no output holds the term.
- **Pause.** `share pause`, then `share push`: exit 3 `share_paused`. `share resume` lets it go again.
- **Follow.** Start `share push --follow` in the background; run `stage W1`; the target `run.json` has the `stage.enter` within about 2 s. Pass the final gate and `end`: the follower exits 0.
- **Quick.** Start `share quick --tunnel none` in the background; GET the printed `url`: 200 with the page CSP header; POST: 405.
- **Doctor.** `share doctor`: `{"ok":true,"checks":[{"id":"target-dir","ok":true,…}, …]}`; the target folder is empty after it.
- **Page.** Serve the share folder with a static server and open it with Playwright at 390×844, dark: the mark, the gate with no buttons; `npm run test:e2e` runs this as `e2e/share.spec.ts`.

## Gotchas

- A snapshot does not open as a file (`file://`): browsers do not run a page's module scripts there. Use `share quick --tunnel none` for a local look.
- The log cannot be edited, so a private term in a past event blocks that run for good until the term leaves the list.
- `s3` against a local store (such as SeaweedFS in Docker, `server -s3` with an `anonymous` Read identity) needs anonymous reads for the public fetch. `test/cli-share-s3.test.ts` runs only with `MYCS_TEST_S3_ENDPOINT`, `MYCS_TEST_S3_KEY` and `MYCS_TEST_S3_SECRET` set; remove the container after.
- A tunnel exposes the snapshot to the internet while it runs: use test data and stop it after the check.
