# Studio page

The studio page lets the user watch a run and steer it in a browser. `mycs serve` serves one project: the page API, a live event stream, the media files of its assets and the built page. The page shell is built: the top bar (project, run, run state, spend ring, command palette), the gate banner that the user answers instead of in chat, the "events since you last looked" bar, the stage list with sign-off marks, the details pane, and the feed drawer with the replay scrubber and the pause, resume and stop controls. Page actions go through the same core actions as the CLI, written `by: user`. **The centre (composed blocks and media) is not built yet: it shows "Nothing here yet".**

## Sub-features

Server:

- `serve-start` prints `{"url"}` and writes `.my-creative-studio/serve.json` `{url,pid,started_at}`; a second `mycs serve` for the same project prints `{"url","reused":true}` and exits 0.
- `serve-stop` on SIGINT or SIGTERM removes `serve.json`.
- `api-bootstrap` `GET /api/bootstrap` → `{project,runs,events,assets,workflows,version}`.
- `api-stream` `GET /api/stream`: server-sent events, `event` messages (id = event log line index) and `asset` messages (no id; every asset record is sent on connect); `Last-Event-ID` (or `?lastEventId=`) resumes after that line; a heartbeat comment every 15 s.
- `api-gate-answer` `POST /api/runs/:run/gates/:gate {answer,note?}` and `api-run-control` `POST /api/runs/:run/control {action: pause|resume|stop, reason?}` → 200 `{event}`, 409 refusal JSON, 400 `{error,hint}`, 503 `{error,hint}` while another process holds the log lock (retry).
- `frame` `GET /frame/:run/:block`: the latest `doc.put` body of an `html` block as one document, with `<base href="/media/">` and its own CSP (inline and CDN scripts, no connect-src); the page embeds it as `<iframe sandbox="allow-scripts" src="/frame/…">`. 404 for a block that is not `html` or does not exist.
- `media` `GET /media/<path>`: only a path an asset record names, inside the project (no `..` or symlink escape); `Range` gives 206.
- `guard` Host must be the served address (403); a POST needs `Origin` equal to the served origin (403; a sandboxed frame's `Origin: null` too) and `Content-Type: application/json` (415). On a loopback bind, `localhost`, `127.0.0.1` and `[::1]` with the same port count as the same address; any other bind (`--host <private address>`) only its own address.
- `page-static` the built page with the CSP header; a path with no file extension gets `index.html`.

Page shell:

- `page-load`: the page loads `/api/bootstrap`, then follows `/api/stream`; new events show without a reload.
- `page-gate-answer`: one button per answer the gate accepts (`allowedAnswers`); Notes opens a text field; a 409 refusal shows under the buttons; a 503 or a lost connection shows "Try again".
- `page-run-controls`: Pause or Resume, and Stop (asks first), in the feed drawer; a refusal shows in a red strip under the top bar.
- `page-replay`: the scrubber (and J, K) shows the run at a past event; answers are off while replaying; Esc goes back to live.
- `page-since`: "N events since you last looked", per project folder and run in localStorage; E marks them read.
- `page-keys`: every action is a palette command (⌘K or Ctrl+K); single keys J K D M I F A N E W Esc.
- `page-states`: loading, failed load (with a retry), no runs, and "server stopped answering".
- Planned (centre): `page-blocks`, `page-media`.

## How to get to it (user POV)

- `mycs serve [--host <address>] [--port <n>]` in the project folder (default `127.0.0.1`, port 0 = a free port); the user opens the URL it prints. Ctrl+C stops it.
- The page opens the newest run; `#/?run=<id>` opens one run.

## Driving it with drive.mjs

Preconditions:

- A fresh `up` folder with `run start --title "Page proof" --size standard`, `stage W1` and `gate open concept-and-budget --title "Pick a concept" --options night-drive,city-lights` done.
- For the page steps: `npm run setup:check` shows `✓ chromium`, and `npm run build` wrote `dist/viewer/`.

Server API:

- **Start.** `node $D serve <dir>` prints `{"url","pid"}` (output in `evidence/serve.out`). Then `run -- serve`: stdout `{"url":<same>,"reused":true}`, exit 0.
- **Bootstrap.** `node $D http <dir> GET /api/bootstrap`: status 200; the body has `runs:[{"id":"r1","title":"Page proof",…}]`, three events, `workflows:{}`.
- **Stream.** Start `node $D stream <dir> --for 3 &`, wait about 0.5 s, then `run -- say hi`. `evidence/stream.jsonl` has the backlog (`id` 0–2) and the `say` event with `id` 3; its `receivedAt` is under 300 ms after the event's `at`.
- **Guard.** With `G=/api/runs/r1/gates/concept-and-budget`: `http <dir> POST $G --json '{"answer":"night-drive"}' --origin http://attacker.example` → 403; the same with `--type text/plain` → 415; `http <dir> GET /api/bootstrap --host attacker.example:<port>` → 403. None writes an event.
- **Bad body.** `http <dir> POST $G --json '{}'` → 400 `{error,hint}`.
- **Gate answer.** `http <dir> POST $G --json '{"answer":"night-drive"}'` → 200, `event.by` is `user`. The same again → 409 `{"refused":true,"code":"gate_not_open",…}`.
- **Run control.** `http <dir> POST /api/runs/r1/control --json '{"action":"pause","reason":"Lunch"}'` → 200 `run.pause` by `user`; `run -- status --json` shows `"paused":true` and no waiting gate.
- **Frame.** Write `work/t.html` (a document with a `<head>`), then `run -- doc put html timeline --file work/t.html`. `http <dir> GET /frame/r1/timeline` → 200, the body is the file with `<base href="/media/">` after `<head>`, and `content-security-policy` starts `default-src 'none'; script-src 'unsafe-inline' https://cdn.jsdelivr.net`. `GET /frame/r1/nope` → 404.
- **Frame POST refused.** `http <dir> POST /api/runs/r1/control --json '{"action":"pause"}' --origin null` → 403, no event.
- **Loopback alias.** `http <dir> POST $G --json '{"answer":"night-drive"}' --host localhost:<port> --origin http://localhost:<port>` → 200 by `user` (use it instead of the plain gate answer below, or reopen the gate).
- **Busy lock.** Write `{"pid":1}` to `project/.my-creative-studio/log.lock`, then a gate POST: after about 5 s, 503 `{error,hint:"try again in a few seconds"}` and no event. Delete the lock file after.
- **Page route.** `http <dir> GET /runs/r1` → 200 HTML with `id="root"` and the `content-security-policy` header.
- **Proof.** `node $D capture <dir>`: `events.jsonl` ends with `say` by `agent`, `gate.resolve` by `user`, `run.pause` by `user`. Requests and responses are in `evidence/http.jsonl`.

Page shell (use a second `up` folder, or one where the gate is still open):

1. **Waiting run.** In a fresh `up` folder: `run start --title "Trail shoe teaser" --size standard`, `stage W0`, `say "Brief drafted."`, `stage W1`, `gate open concept-and-budget --title "Pick a concept and approve the budget" --options night-drive,city-lights`. `run -- wait --timeout 1` → `{"status":"waiting",…}`.
2. **Serve.** `node $D serve <dir>`; keep the `url`.
3. **Load at both sizes.** With Playwright (Chromium), open `<url>/` at 1280 × 800 and at 390 × 844 (`isMobile`, `hasTouch`). Wait for `getByTestId('gate-banner')`. Keep `evidence/page-gate-1280.png`, `evidence/page-gate-390.png` and an ARIA snapshot of `body` per size (`page-gate-<size>.aria.yml`). Collect `pageerror` and console errors: there must be none (a CSP violation shows here).
4. **Check at 1280 px.** The top bar reads `<project folder> / Trail shoe teaser` with the `waiting on you` chip (`getByTestId('run-state')`) and the spend ring `$0.00 / $10.00`; the gate banner buttons read `Night-drive`, `City-lights`, `Notes`, `Reject`; the stage list ticks Brief and shows `Gate · concept-and-budget` under Concept; the details pane says `waits on you`. Optional: F opens the feed; K shows `Replay · event k of N`; Esc goes back to live; ⌘K lists every command.
5. **Check at 390 px.** One column: the gate banner first, then a `Latest` line (no since bar), the stages as one scrolling row with Concept in view, and the panel button (name `Show or hide details`) opens the details as a bottom sheet; no key caps show.
6. **Answer from the page.** At 1280 px press A (focus moves to `Night-drive`), then Enter. The banner detaches with no reload, the chip turns `running`, and the Concept stage title reads `signed off <time> by you`. Keep `evidence/page-after-answer-1280.png` and its ARIA snapshot.
7. **Prove it.** `run -- wait --timeout 1` → `{"status":"resolved","gate":"concept-and-budget","answer":"night-drive","note":null}`, exit 0. `node $D capture <dir>`: the last line of `events.jsonl` is `gate.resolve` with `"by":"user"` and `"answer":"night-drive"`.

Teardown: `node $D serve-stop <dir>` → `{"stopped":true,"serveJsonRemoved":true}`; `down` also stops a server that is still running.

## Gotchas

- `media` cannot be driven on the real path until a command writes asset records (`mycs asset add`, a later task); until then `test/server.test.ts` covers Range, `..` and symlink escapes, and the proof reports `media` as not driven.
- On a private network bind the guard compares the Host header with that address exactly: open the page at the URL `serve` printed.
- A busy log lock blocks the whole server for up to 5 s (the core lock waits synchronously): the stream and other requests stall meanwhile.
- A stream client without `Last-Event-ID` gets every event from line 0; skip ids you already have from `/api/bootstrap`. The page asks for `?lastEventId=<bootstrap events - 1>` on its first connect and keeps each event and asset once, by id.
- The page CSP allows only same-origin files: the build inlines no assets (`assetsInlineLimit: 0`), because inlined `data:` fonts are blocked.
- The top bar shows the project folder name, so a drive.mjs scratch reads `project`.
- The since bar shows nothing on the first visit to a run: that visit records the newest event as the baseline (localStorage `mycs:seen:<project dir>:<run>`). To show it in a proof, set that key to an earlier event id before the load (`addInitScript`).
- Key caps show only with a fine pointer that can hover, so phone screenshots show none; that is expected.
- The user can turn single-character keys off from the palette (localStorage `mycs:single-keys` = `off`); Esc and ⌘K still work.
