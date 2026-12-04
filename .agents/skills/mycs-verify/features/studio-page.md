# Studio page

The studio page lets the user watch a run and steer it in a browser. `mycs serve` serves one project: the page API, a live event stream, the media files of its assets and the built page. The page shell is built: the top bar (project, run, run state, spend ring, command palette), the gate banner that the user answers instead of in chat, the "events since you last looked" bar, the stage list with sign-off marks, the details pane, and the feed drawer with the replay scrubber and the pause, resume and stop controls. Page actions go through the same core actions as the CLI, written `by: user`. The centre draws the selected stage as a document (the agent's `say` lines and composed blocks in the order they were written, the stage gate in place, the delivery table at W6) or as media (a batch board of takes, one column per slot); D, M and the palette switch the mode.

## Sub-features

Server:

- `serve-start` prints `{"url"}` and writes `.my-creative-studio/serve.json` `{url,pid,started_at}`; a second `mycs serve` for the same project prints `{"url","reused":true}` and exits 0.
- `serve-stop` on SIGINT or SIGTERM removes `serve.json`.
- `api-bootstrap` `GET /api/bootstrap` → `{project,runs,events,assets,workflows,version}`; `workflows` holds the `layout` of each `workflows/*.md` header, shipped and from the studio home (see [skill-and-workflows.md](./skill-and-workflows.md)).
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
- `page-stages`: the stage list comes from the run's events. A stage the run never entered is `skipped` (the run went past it) or not reached, whatever its gate says; an open gate waits under the stage it was asked in (the final gate asked at W6 shows under Delivery); an entered stage is signed off when its gate passed, else done once the run moved on (or the run ended in it); a signed or done stage shows a tick. The row tooltip and the details pane read one summary (`stageSummary` in `viewer/src/model/run-view.ts`): the same state words, and under `Gate` only the gates opened in that stage (a gate the studio passed on its own with no `gate.open` is not named), else `none`.
- `page-feed-bar`: the feed toggle, the scrubber with its event dots, the latest line and the run controls never overlap; on a phone the scrubber has its own row.
- `page-blocks`: document mode. `brief` (a form with the questions and answers), `concepts` (cards; the concept a gate answer names shows `picked`), `storyboard` (one row per clip: in–out time, length, hook, why), `card` (Markdown with tables; raw HTML shows as text), `html` (`<iframe sandbox="allow-scripts" src="/frame/<run>/<block>">`, no `allow-same-origin`). A body that does not fit its schema, or a type with no view (`script`, `look`, `cast`, `sound`), shows as a plain card with the raw JSON folded away. Clicking a block header shows its versions in the details pane. Empty states: `Not reached yet`, `Skipped`, `Nothing here yet`.
- `page-delivery`: at W6, one row per deliverable (latest version, its checks as chips, what blocks it), then `Delivered files`: one row per file `deliver.platform` delivered (deliverable, platform, `deliver/<platform>/<deliverable>.<ext>`, its spec checks, what blocks it), and a `Blocks delivery:` line from the same rule as `mycs end` that names what each check is on (`reviewer on clip-2 v1 (not run)`, `loudness on clip-1 for reels (fail)`).
- `page-gate-detail`: a gate's `--detail` shows one line per item (split at `;` and line breaks), in the gate bar and in the gate in the centre. On a phone the gate bar shows only the question and the answers, so the first clip starts above the fold; the detail shows once, in the centre.
- `page-theme`: the page is dark unless the user picks otherwise: `Theme: dark`, `Theme: light` and `Theme: system` in the palette, and the `Theme` picker in the top bar (desktop). The choice is kept in localStorage `mycs.theme` and set as `data-theme` on `<html>` by `viewer/src/theme/theme.ts` before the first render; the tokens default to dark, so the page never flashes light.
- `page-motion`: short fades (120–200 ms, opacity, transform and colour only, so no layout shift) when a gate opens or is being answered, the centre switches mode, a feed line arrives and a card or chip changes state; none with `prefers-reduced-motion: reduce`.
- `page-gate-decision`: a gate that waits at the selected stage shows in the centre, in both modes, with what it decides and the same answers as the gate bar (same `by: user` action; off while replaying): at `final` and `version`, one card per deliverable (its latest version playing in place, opening on a frame from the middle of the clip, `v<N> · <length> s` from its `duration` check, its checks as chips, and what blocks it in plain words, or `Nothing blocks it.`); at a gate with `--asset`, that asset as one card; at `storyboard`, `concept-and-budget` and `brief`, their blocks (not drawn twice when the stage document already shows them). It also names each earlier approval whose subject changed, with `Show changes in <stage>`. Cards stack on a phone and the video never outgrows the screen.
- `page-changed`: a passing user answer whose subject changed later (a `doc.put` after the answer, with a new body, of a block written in the gate's stage before the answer) shows `changed after you approved` on its gate card in the document, with `Show changes`, which scrolls to the block; the block is highlighted and lists, for a plan, each changed row with its fields before (struck) and after. Answering the gate again clears it. `viewer/src/centre/decisions.ts` (`approvalChanges`, `rowChanges`) derives it from events.
- `page-media`: media mode. One column per slot of the takes of the whole run, whatever stage made them (`This stage only`, also a palette command kept in localStorage `mycs:media-stage-only`, shows the takes added in the selected stage only); each take is a 9:16 tile (`<video preload="metadata">` from `/media/<path>#t=<half its measured duration>`, so the tile shows a 9:16 frame of the take itself; no poster image), its status chip (draft, picked, rejected) and one chip per check (pass, fail, not run). A click selects the take: the details pane shows its checks, the tool and settings, `Made from` (the asset parents) and `Contact sheet` (an image made from the take, such as `frames.contact`). `Safe zones` (also a palette command, kept in localStorage `mycs:safe-zones`) draws the safe-zone frame.

Page tests:

- `e2e`: `npm run test:e2e` runs `e2e/*.spec.ts` in Chromium at 390 × 844 (phone) and 1440 × 900 (desktop), the two projects of `playwright.config.ts`. Each test serves its own copy of the recorded clips run (`e2e/fixtures/clips-run/`) with `bin/mycs serve`; ffmpeg makes small stand-ins for its media files. Any page error, console error or Content Security Policy violation (page or frame) fails the test. The recorded run waits at the final gate in Review rounds (W5), with versions made in Production and Post and the plan changed after the user approved it. It follows the gate rules: the scratch user sets the $10 budget in the home settings, every `ask` gate is answered `--by user` before the run moves on, and a first final round that the user passed lets clip-1 ship before the final gate asks again. `run-page.spec.ts` covers `page-load`, `page-stages`, `page-feed-bar` (bounding boxes at both sizes), `page-blocks`, `page-gate-decision` (the video box inside the screen), `page-changed`, `page-media`, `page-delivery`, `page-gate-answer`, `page-run-controls`, `page-replay`, `page-since` (desktop only: the phone has no since bar), `page-keys` and the live stream (`mycs say` while the page is open). `budgets.spec.ts` (desktop only, except the latency test at both sizes) holds the budgets and prints what it measured: first content in the centre (a block, the delivery table or the waiting gate) under 1000 ms after navigation from a warm server, a `mycs say` line on the open page under 300 ms after the event's `at` (`event to page: …`), `/api/bootstrap` of the recorded run under 24 000 bytes, the page scripts under 245 000 bytes gzip.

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
7. **Prove it.** `run -- wait --timeout 1` → `{"status":"resolved","gate":"concept-and-budget","answer":"night-drive","note":null}`, exit 0. `node $D capture <dir>`: the last line of `events.jsonl` is `gate.resolve` with `"by":"user"`, `"answer":"night-drive"` and `"via":"page"` (an answer relayed with `mycs gate resolve` has `"via":"cli"`); the feed line ends `· answered on the page`.

Centre (blocks and media; a fresh `up` folder, then `serve` it). Take each screenshot at 1280 × 800 and 390 × 844 and collect page and console errors (none expected):

1. **Blocks.** Write `work/brief.json`, `work/concepts.json` (ids `night-drive`, `city-lights`), `work/plan.json` (2–3 rows with `in_s`, `out_s`, `hook`, `why`), `work/card.md` (a GFM table and a `<script>` line) and `work/timeline.html` (a script that writes `window.origin`). Run `run start --title "Lecture clips" --size standard`, `stage W0`, `say …`, `doc put brief brief --file work/brief.json`, `stage W1`, `say …`, `doc put concepts concepts --file work/concepts.json`, `gate open concept-and-budget --title "Pick a concept" --options night-drive,city-lights`.
2. **W1 with the gate.** Click Concept: the `say` line, two concept cards and the gate card `needs you` under them. Then `gate resolve concept-and-budget night-drive --by user`: the first card shows `picked` and the gate card `approved <time>`.
3. **Plan.** `stage W2`, `doc put storyboard plan --file work/plan.json --title "Clips plan"`, `say …`, `doc put card captions --file work/card.md`, `doc put html timeline --file work/timeline.html`, `gate open storyboard --title "Approve the clips plan?"`. Pre-production shows the rows with `m:ss.s–m:ss.s · <length> s`, the table, the `<script>` line as text, and the frame text `origin: null` (the frame has no page origin). A second `doc put card captions …` and a click on its header list v1 and v2 under `Versions`.
4. **Board.** Make 9:16 clips: `ffmpeg -f lavfi -i testsrc2=size=360x640:rate=30:duration=3 -c:v libx264 -pix_fmt yuv420p work/take1.mp4` (2–3 of them). `gate resolve storyboard approve --by user`, `stage W3`, `asset add work/take1.mp4 --licence public-domain --source "test pattern" --slot c1` (two takes in `c1`, one in `c2`), `check record --asset <id> --kind measured --name duration --verdict pass`, one `--verdict fail` and one `--kind reviewed … --verdict not_run`, `asset status <id> pick` and `… reject`. Production opens in media mode: columns `C1`, `C2`, playable tiles (the frames load through `/media/`), status and check chips, the rejected take dimmed; `Safe zones` draws the frame; a tile click fills `Selected take`, `Checks`, `Made from`.
5. **Delivery.** `stage W6`, `version add <deliverable> --asset <id>` for a take with passing checks and one with the `not_run` check: Delivery lists both, the second blocked by `review`; `end` exits 3 `delivery_blocked` with the same check.

Page tests (`e2e`; no `up` folder, each test makes its own temp project and home):

1. `npm run build` first: the tests serve `dist/`, and a stale build tests old code (they fail at once only when `dist/` is missing).
2. `npm run test:e2e; echo "exit=$?"`: exit 0. The list reporter prints the budget lines (`first meaningful paint: …`, `event to page (phone|desktop): …`, `bootstrap payload: …`, `page scripts: …`).
3. Screenshots of document mode (Pre-production), media mode (Production), the delivery table, the final gate in the centre and the changed plan at each size: `test-results/<test>/{document,media,delivery,final-gate,changed-plan}-<phone|desktop>.png`.
4. After a change to the run format or the CLI output: `node e2e/fixtures/record.mjs` records the run again through the built CLI (about 10 s; needs ffmpeg). Do not edit the logs by hand.

Teardown: `node $D serve-stop <dir>` → `{"stopped":true,"serveJsonRemoved":true}`; `down` also stops a server that is still running.

## Gotchas

- `media` is driven through the board tiles (step 4 of Centre); `test/server.test.ts` covers Range, `..` and symlink escapes.
- `Made from` and the contact sheet need assets with `parents`: `asset add` writes none, so until a tool (`mycs run <tool>`) makes takes from a source, the lineage shows only the take itself and the details show no contact sheet (`viewer/src/centre/centre.test.tsx` covers both). A take with no `duration` check opens on its first frame.
- The `html` frame always shows the latest version of its block, also while you replay an earlier event.
- To screenshot a gate that is already answered, replay to it (K) instead of making a new run.
- A stage click in Playwright: match the stage name from the start (`hasText: /^Production/`); a plain `Production` also matches `Pre-production`.
- On a private network bind the guard compares the Host header with that address exactly: open the page at the URL `serve` printed.
- A busy log lock blocks the whole server for up to 5 s (the core lock waits synchronously): the stream and other requests stall meanwhile.
- A stream client without `Last-Event-ID` gets every event from line 0; skip ids you already have from `/api/bootstrap`. The page asks for `?lastEventId=<bootstrap events - 1>` on its first connect and keeps each event and asset once, by id.
- The page CSP allows only same-origin files: the build inlines no assets (`assetsInlineLimit: 0`), because inlined `data:` fonts are blocked.
- The top bar shows the project folder name, so a drive.mjs scratch reads `project`.
- The since bar shows nothing on the first visit to a run: that visit records the newest event as the baseline (localStorage `mycs:seen:<project dir>:<run>`). To show it in a proof, set that key to an earlier event id before the load (`addInitScript`).
- Key caps show only with a fine pointer that can hover, so phone screenshots show none; that is expected.
- zod probes `new Function` when a schema is made unless it runs jitless, and the browser reports the probe as a CSP violation (`script-src blocked eval`). `viewer/src/zod-config.ts` sets jitless and must stay the first import of `main.tsx`.
- The repo type-checks without the DOM library, so browser code in `e2e/` (init scripts, `page.evaluate`) goes in as text; do not add `/// <reference lib="dom" />`, which would let `src/` use browser globals too.
- The recorded asset records keep the hashes of the recorded files; the ffmpeg stand-ins do not match them, and nothing on the page path reads the hash.
- The user can turn single-character keys off from the palette (localStorage `mycs:single-keys` = `off`); Esc and ⌘K still work.
