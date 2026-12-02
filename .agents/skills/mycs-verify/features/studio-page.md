# Studio page

The studio page lets the user watch a run and steer it in a browser: the feed, the composed blocks, the spend, and the open gate, which the user answers on the page instead of in chat. `mycs serve` serves one project: the page API, a live event stream, the media files of its assets and the built page. Page actions go through the same core actions as the CLI, written `by: user`. **The server is built; the page UI is not built yet.**

## Sub-features

- `serve-start` prints `{"url"}` and writes `.my-creative-studio/serve.json` `{url,pid,started_at}`; a second `mycs serve` for the same project prints `{"url","reused":true}` and exits 0.
- `serve-stop` on SIGINT or SIGTERM removes `serve.json`.
- `api-bootstrap` `GET /api/bootstrap` → `{project,runs,events,assets,workflows,version}`.
- `api-stream` `GET /api/stream`: server-sent events, `event` messages (id = event log line index) and `asset` messages (no id; every asset record is sent on connect); `Last-Event-ID` (or `?lastEventId=`) resumes after that line; a heartbeat comment every 15 s.
- `api-gate-answer` `POST /api/runs/:run/gates/:gate {answer,note?}` and `api-run-control` `POST /api/runs/:run/control {action: pause|resume|stop, reason?}` → 200 `{event}`, 409 refusal JSON, 400 `{error,hint}`, 503 `{error,hint}` while another process holds the log lock (retry).
- `frame` `GET /frame/:run/:block`: the latest `doc.put` body of an `html` block as one document, with `<base href="/media/">` and its own CSP (inline and CDN scripts, no connect-src); the page embeds it as `<iframe sandbox="allow-scripts" src="/frame/…">`. 404 for a block that is not `html` or does not exist.
- `media` `GET /media/<path>`: only a path an asset record names, inside the project (no `..` or symlink escape); `Range` gives 206.
- `guard` Host must be the served address (403); a POST needs `Origin` equal to the served origin (403; a sandboxed frame's `Origin: null` too) and `Content-Type: application/json` (415). On a loopback bind, `localhost`, `127.0.0.1` and `[::1]` with the same port count as the same address; any other bind (`--host <private address>`) only its own address.
- `page-static` the built page with the CSP header; a path with no file extension gets `index.html`.
- Planned (page UI): `page-feed`, `page-blocks`, `page-spend`, `page-gate-answer`, `page-run-controls`.

## How to get to it (user POV)

- `mycs serve [--host <address>] [--port <n>]` in the project folder (default `127.0.0.1`, port 0 = a free port); the user opens the URL it prints. Ctrl+C stops it.

## Driving it with drive.mjs

Preconditions:

- A fresh `up` folder with `run start --title "Page proof" --size standard`, `stage W1` and `gate open concept-and-budget --title "Pick a concept" --options night-drive,city-lights` done.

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
- **Teardown.** `node $D serve-stop <dir>` → `{"stopped":true,"serveJsonRemoved":true}`; `down` also stops a server that is still running.
- **Planned (page UI).** Drive the page with Playwright (the repo's `e2e/` setup) at 390 px wide and at desktop size; answer the open gate on the page; prove it as above. Keep an ARIA snapshot and a screenshot per size in `evidence/`.

## Gotchas

- `media` cannot be driven on the real path until a command writes asset records (`mycs asset add`, a later task); until then `test/server.test.ts` covers Range, `..` and symlink escapes, and the proof reports `media` as not driven.
- On a private network bind the guard compares the Host header with that address exactly: open the page at the URL `serve` printed.
- A busy log lock blocks the whole server for up to 5 s (the core lock waits synchronously): the stream and other requests stall meanwhile.
- A stream client without `Last-Event-ID` gets every event from line 0; skip ids you already have from `/api/bootstrap`.
