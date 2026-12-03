# Motion from code

The agent writes Remotion code in a motion project under `work/motion/<name>/` (`mycs motion init` writes a 9:16 title card to start from). `motion.preview` bundles it with the Remotion Player in about a second and records the bundle as the next version; the review room plays that version live in a sandboxed frame, and the user pins notes on it like on a video. `motion.render` renders it in Remotion's headless browser, checks the MP4 and records it as the next version. Remotion is never bundled: `mycs motion install` fills a shared cache once per machine, and `mycs doctor` reports it.

## Sub-features

- `motion-cache`: `doctor` and `setup` show `Remotion (motion)`: `!` with the cache folder, what is missing, `mycs motion install adds it on demand` and the licence (no `fix:` line, so `setup` does not ask every user for the install); `✓` with the version once installed. `MYCS_REMOTION_DIR` names another cache folder.
- `motion-install`: `motion install` writes the cache `package.json`, runs `npm install` (its output on stderr) and downloads the headless browser into the cache's `node_modules/.remotion/`; stdout is one line `{"dir","version","missing"}`.
- `motion-init`: `motion init <name>` copies the scaffold and the font; it never writes over a project and takes only a plain name.
- `motion-preview`: the version is a `.js` asset of type `other` with `settings` (composition, size, fps, length, props, source hash); a build error names the file and line; a missing composition lists the ids; code outside `work/` is refused.
- `motion-frame`: `/motion/<run>/<asset>` serves the frame document with a policy that has no `unsafe-eval`, no inline script and no `connect-src`; any other asset is 404.
- `motion-review`: the review room shows the preview with "live preview, not rendered", plays and seeks it, pins notes at the playhead; a static snapshot shows the render that follows the preview instead.
- `motion-render`: the version is an MP4 with `duration`, `size`, `black_frames` and `audio` checks; project files reach the composition only through `projectFile()` (asset record paths, served on 127.0.0.1 during the render).

## How to get to it (user POV)

- `mycs doctor`, `mycs motion install`, `mycs motion init <name>`.
- `mycs run motion.preview --code work/motion/<name> --composition <id> --deliverable <name> [--props <file>]`.
- `mycs run motion.render --code work/motion/<name> --composition <id> --deliverable <name> [--props <file>]`.
- The studio page in the review room (stage `W5`, media mode).

## Driving it with drive.mjs

Preconditions: `media tools` and `screenshot` capabilities; a full motion cache (`MYCS_REMOTION_DIR=<cache> mycs motion install`, about 250 MB, once). The repo's own `node_modules` is a preview-only cache (no renderer), which the tests use.

- **Doctor.** `doctor` with an empty cache folder: the `!` line as above, exit 0. After the install: `✓ Remotion (motion): 4.0.548 in <dir>`.
- **Preview.** `motion init title-card`, `run start --title "Title card" --size standard --budget 0 --by user`, `stage W5`, then `run motion.preview --code work/motion/title-card --composition TitleCard --deliverable title-card --props work/motion/title-card/props.json`. Exit 0 in about a second; `"version":{"deliverable":"title-card","version":1,"path":"renders/title-card/v1.js"}`.
- **Page.** `node $D serve <dir>`, open the URL at a phone and a desktop size: the review room shows `title-card v1 · live preview, not rendered`, the card plays, the clock reads `/ 0:03.0`. Tap the preview to pin a note; `events.jsonl` has `note.add` with `"by":"user"` and its `at_s`. The browser console has no error and no CSP violation.
- **Render.** Change the code (for example the title size), then `run motion.render` with the same flags. Exit 0 after about 10 s; v2 is `renders/title-card/v2.mp4`; all 4 checks `pass`. `ffprobe` shows h264 1080x1920, 30 fps, 3.0 s, an aac track.

## Gotchas

- Remotion keeps its headless browser in `node_modules/.remotion` of the working folder's package, so the tools run each Remotion step with the cache as the working folder (`inMotionDir`); otherwise a render downloads a second browser into the project.
- The preview bundle is a classic script loaded from `/media/`, not an inline module: the frame policy allows only `script-src <origin>/media/`.
- `npm test` renders for real only where `MYCS_REMOTION_DIR` names a full cache and `CI` is not set; elsewhere a fake renderer (an ffmpeg test video) covers the wrapper.
