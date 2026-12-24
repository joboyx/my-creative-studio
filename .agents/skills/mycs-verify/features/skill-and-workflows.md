# Skill and workflows

The skill folder `skills/my-creative-studio/` is what ships to users: the agent that runs a job reads its `SKILL.md`, then the workflow file it names (`workflows/clips.md`), and runs the commands they give, in order. A workflow is Markdown with a header (`name`, `layout`, gates, tools); `mycs serve` sends each header's `layout` to the page in `/api/bootstrap` (`workflows:{<file name>:{layout}}`), and the page draws the W3 to W5 stages of a run started with `--workflow <file name>` in that layout. A workflow file in the studio home's `workflows/` replaces the shipped one with the same name. The top-level `mycs --help` ends with `Flow:`, the run loop in short.

## Sub-features

- `skill-docs`: every `mycs …` command in a code block or an inline code span of `skills/my-creative-studio/SKILL.md`, its `references/*.md`, `workflows/*.md` and `README.md` exists in the built CLI, and its flags, flag values and argument values match its `--help` (`test/skill-docs.test.ts`).
- `workflow-layout`: `GET /api/bootstrap` has `"workflows":{"clips":{"layout":"batch"}}`; a home `workflows/<name>.md` adds or replaces one; a file with no header gives `{}`.
- `workflow-words`: `run start --workflow clips` writes `"part_name":{"one":"clip","many":"clips"}` into `run.start`, and each `stage` writes the `name` and `expect` of its step into `stage.enter`; Now shows them ("Step now"). A home workflow with no `part` and `steps`, and a run with no workflow, write none and Now reads without them.
- `plan-example`: every workflow has one plan as JSON that `doc put storyboard` accepts (`test/workflows.test.ts`).
- `flow-help`: `mycs --help` ends with `Flow:`, the run loop as numbered steps from `mycs doctor` to `mycs end`.
- `clips-run`: the clips workflow followed as written, by an agent with no other context, from `mycs doctor` to `mycs end`.
- `skill-launcher`: `skills/my-creative-studio/scripts/mycs`, called through a symlink of the skill folder, installs and builds on the first run and when the lockfile or a source is newer than the install or the bundle, never on a second run with no change; stdout carries only the CLI's output (`test/skill-launcher.test.ts`). On the real path: copy the repo without `node_modules/` and `dist/` to a scratch folder, link its skill folder, and run `<link>/scripts/mycs doctor` twice: the first run prints `installing dependencies` and `building the CLI` on stderr, the second prints neither.

## How to get to it (user POV)

- The user asks an agent to cut clips from a video; the agent reads `SKILL.md` and `workflows/clips.md`.
- `mycs --help`; `mycs serve` and the page.

## Driving it with drive.mjs

Preconditions:

- A fresh `up` folder, the `media tools` capability, uv, and macOS `say` (no downloaded or private media).

- **Source.** `say -o <evidence>/speech.aiff "<about 120 words in 15 or so sentences, with two moments that stand alone>"`, then `ffmpeg -v error -f lavfi -i testsrc2=size=1280x720:rate=25 -i <evidence>/speech.aiff -shortest -c:v libx264 -pix_fmt yuv420p -c:a aac <project>/sources/talk.mp4`.
- **Cold run.** Read only `SKILL.md` and `workflows/clips.md`, then run each command they give with `node $D run <dir> -- …`, in order, as the agent would. Answer the `storyboard` and `final` gates with `gate resolve … --by user`, as the relay of a pretend user. Start the page with `node $D serve <dir>`. Write down every place where the docs left you to guess, and fix the doc.
- **Expected.** `run start … --workflow clips` → `{"run":"r1"}`; `gate open brief` → `"waiting":false` (auto under `checkpoints`); `gate open storyboard` → `"waiting":true`, and `gate resolve storyboard approve --by agent` is exit 3 `needs_user`; `pilot-take` and `version` pass at once; `gate open final` before any review is exit 3 `review_missing`; with a `not_run` review the final gate offers `accept-not-run`; after the user's `accept-not-run`, `deliver.platform` writes `deliver/<platform>/<clip id>.mp4`; `end` is exit 0.
- **Layout.** With the server up, `node $D http <dir> GET /api/bootstrap`: `"workflows":{"clips":{"layout":"batch"}}`.
- **Proof.** `node $D capture <dir>`; keep `evidence/transcript.jsonl` and `evidence/events.jsonl`, and list the guesses and the doc fixes in the report.
- **Eval check.** `evals/run.sh <job> --project <dir>/project` checks a finished run from its project folder only (see `evals/` in `AGENTS.md`). `clip-test-pattern` passes on a run that delivered one clip to Reels; `clips-long-talk` needs 3 captioned clips each to Reels and Shorts from the public-domain speech that `evals/clips-long-talk/fetch.sh` downloads, with the gates answered on the page by `evals/clips-long-talk/answer-gates.mjs --root <dir>/project --shots <evidence>/shots`. Delete one delivered file in a copy of the project: the check fails and names the file.

## Gotchas

- `say` speaks fast; `captions.make` joins or rebalances a short line inside a clip, so only a line at the clip start or end can fail `min_on_screen` (the cut is too close to the words); the workflow says to move that bound to a sentence bound.
- `deliver.platform` can miss `loudness` (about −15.2 LUFS against −14 ±1) on a short `say` clip with sharp peaks: the linear gain stops at the −1.5 dBTP ceiling. The failed file ships nowhere and does not block `end`.
- The scratch home from `up` has a $10 budget (set by `up` as the scratch user, not by `setup`), so `run start --size standard` needs no `--budget`. With no `budget_usd` in the home settings the run is free ($0): it starts, and no gate asks.
