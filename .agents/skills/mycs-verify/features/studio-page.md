# Studio page

The studio page lets the user watch a run and steer it in a browser. The page shell is built: the top bar (project, run, run state, spend ring, command palette), the gate banner that the user answers instead of in chat, the "events since you last looked" bar, the stage list with sign-off marks, the details pane, and the feed drawer with the replay scrubber and the pause, resume and stop controls. The centre (composed blocks and media) is not built yet: it shows "Nothing here yet". The page server (`mycs serve`) lands separately; every step below that needs it says "after the server merges".

## Sub-features

- `page-load`: the page loads `GET /api/bootstrap`, then follows `GET /api/stream`; new events show without a reload.
- `page-gate-answer`: one button per answer the gate accepts (`allowedAnswers`); Notes opens a text field; a 409 refusal shows under the buttons; a 503 shows a retry.
- `page-run-controls`: Pause or Resume, and Stop (asks first), in the feed drawer; a refusal shows in a red strip under the top bar.
- `page-replay`: the scrubber (and J, K) shows the run at a past event; answers are off while replaying; Esc goes back to live.
- `page-since`: "N events since you last looked", per project folder and run in localStorage; E marks them read.
- `page-keys`: every action is a palette command (⌘K or Ctrl+K); single keys J K D M I F A N E W Esc.
- `page-states`: loading, failed load (with a retry), no runs, and "server stopped answering".
- Planned (centre): `page-blocks`, `page-media`.
- The page posts the same user actions as the CLI (`src/core/actions/`), as `by: user`.

## How to get to it (user POV)

- After the server merges: `mycs serve` in the project folder; the user opens the URL it prints. `#/?run=<id>` opens one run; with no run named, the page opens the newest run.

## Driving it with drive.mjs

Preconditions:

- `npm run setup:check` shows `✓ chromium`; `npm run build` wrote `dist/viewer/`.
- After the server merges: `mycs serve` exists.

Before the server merges, only the view model is proven (`npx vitest run --project viewer`); report every page path as not verified.

Proof, after the server merges:

1. `node $D up --name studio-page`, then start a run and open a gate with the CLI (see [Gates](./gates.md)), so the run waits on the user.
2. Start `mycs serve` on a free port in that scratch project with the scratch home; wait for its ready line.
3. Load the page with Playwright at 390 × 844 (the `phone` project: `isMobile`, `hasTouch`) and at 1280 × 800. To show the since bar, set localStorage `mycs:seen:<project dir>:<run>` to an earlier event id before the load (`addInitScript`).
4. Check at 1280 px: the top bar reads `<project> / <run title>` with the `waiting on you` chip and the spend ring `$<settled> / $<budget>` (or `no budget`); the gate banner shows the gate question and one button per allowed answer; the stage list marks signed stages with a tick and their time and the waiting stage with a gate line under it; the details pane shows the stage and the run facts; F opens the feed; K shows `Replay · event k of N`; Esc goes back to live; ⌘K lists every command.
5. Check at 390 px: one column; the gate banner comes first; a `Latest` line replaces the since bar; the stages are one scrolling row with the selected stage in view; the panel button opens the details as a bottom sheet; no key caps show (touch screen).
6. Answer the gate on the page (A, then Enter on Approve). Prove it: the banner goes away with no reload, `events.jsonl` has a new `gate.resolve` by `user` (`node $D capture <dir>`), and `status --json` no longer lists the gate.
7. Press Pause: prove `run.pause` by `user` in `events.jsonl` and the `paused by you` chip.
8. Stop the server: the red strip "The studio server stopped answering" shows; start it again: the strip goes away.
9. In a fresh project with no runs, the page shows "No runs yet".

Keep a screenshot and an ARIA snapshot per state and size in `evidence/`, named `page-<state>-<390|1280>.png` (states: `gate`, `feed`, `replay`, `palette`, `after-answer`, `empty`). Stop only the server this run started.

## Gotchas

- The page is served at the server root (Vite `base: '/'`) and calls `/api/...` with absolute paths; client routes are hash routes (`#/?run=r2`).
- The first stream connect asks for `?lastEventId=<bootstrap events - 1>`; the browser sends `Last-Event-ID` on its own reconnects. Every connect sends all asset records again; the page keeps each event and asset once, by id.
- The since bar shows nothing on the first visit to a run: that visit records the newest event as the baseline.
- Key caps show only with a fine pointer that can hover, so phone screenshots show none; that is expected.
- The user can turn single-character keys off from the palette (localStorage `mycs:single-keys` = `off`); Esc and ⌘K still work.
