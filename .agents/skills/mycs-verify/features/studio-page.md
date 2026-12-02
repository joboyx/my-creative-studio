# Studio page

**Not built yet.** The studio page lets the user watch a run and steer it in a browser: the feed, the composed blocks, the spend, and the open gate, which the user answers on the page instead of in chat. The task that builds it fills in this file and moves the page proof from "planned" to a recipe.

## Sub-features

- Planned: `page-feed`, `page-blocks`, `page-spend`, `page-gate-answer`, `page-run-controls`. The page shares the user actions in `src/core/actions/` with the CLI.

## How to get to it (user POV)

- Planned: `mycs serve` in the project folder; the user opens the URL it prints.

## Driving it with drive.mjs

Preconditions:

- Planned: the `screenshot` capability is available (`npm run setup:check` shows `✓ chromium`) and `mycs serve` exists.

- **Planned proof.** Start `mycs serve` on a free port in the scratch project with the scratch home, wait for its ready line, and drive the page with Playwright (the repo's `e2e/` setup) at 390 px wide (the `phone` project) and at desktop size. Answer an open gate on the page, then prove the answer in `events.jsonl` (`gate.resolve` by `user`) and in `mycs status --json`. Keep an ARIA snapshot and a screenshot per size in `evidence/`. Stop only the server this run started.

## Gotchas

- Until `mycs serve` exists, report every page path as not verified: there is no page to drive.
