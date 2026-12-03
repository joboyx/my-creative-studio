# 3D scenes and talking heads

`scene3d.build` runs an agent-written Blender Python script headless (factory settings, empty start scene), saves the .blend next to the script in `work/` and records a GLB (`model3d`). `scene3d.render` renders the scene of that asset to an H.264 turntable or camera move, `scene3d.still` to one PNG; both refuse a .blend that changed after its build. Blender is the user's install: `src/core/doctor/blender.ts` finds it (`MYCS_BLENDER`, PATH, the macOS app bundle, snap, /opt), `mycs doctor` and `mycs setup` show it with the install line, and the studio never installs it. Renders run on the GPU: `--gpu-backend metal` on macOS, Cycles picks Metal, OptiX, CUDA, HIP or oneAPI before the CPU; each render records its `device`. The studio page shows a GLB in `<model-viewer>`, loaded on demand (its own chunk and budget), under the page CSP: the build swaps three.js's meshopt decoder for a stub (`viewer/src/review/meshopt-stub.ts`), since it compiles WebAssembly on load.

`avatar.generate` and `video.lipsync` are paid (fal, Replicate): a portrait or footage plus a voice; cost by the audio length (`length_of` in `data/models.json`). Checks: `duration` against the audio, `face` and `av_sync` from `python/face_track.py` through uv (`not_run` without uv; the paid take is kept).

## Sub-features

- `blender-locate`: `doctor` shows `✓ Blender: 4.x (<where>); renders on the GPU: …` or `! Blender: not found` with the install line; `setup` prints that line under "To add what is missing".
- `scene3d-build`: GLB asset with `glb`, `polygons` (`--max-triangles`) and `textures` checks; a raising script is exit 1 with the Python error; a script outside `work/` is refused.
- `scene3d-render`: `frames`, `size`, `black_frames`; settings record `engine`, `device`, `encoder`.
- `scene3d-page`: the review room and media tiles show the GLB in the 3D view; the pin layer is off on it.
- `talking-checks`: `duration`, `face`, `av_sync` with the lag in seconds and its direction.

## How to get to it (user POV)

- `mycs doctor`; `mycs run scene3d.build --script work/scene3d/<name>/scene.py`; `mycs run scene3d.render --scene <asset>`; `mycs run scene3d.still --scene <asset>`.
- `mycs run avatar.generate --model <id> --image <asset> --audio <asset>`; `mycs run video.lipsync --model <id> --video <asset> --audio <asset>`.

## Driving it with drive.mjs

- **No Blender.** `MYCS_BLENDER=test/fixtures/fake-blender/blender.mjs` stands in: it writes the .blend, a real cube GLB and test-pattern frames, so the wrapper, checks and page run end to end. Report the real Blender run as not run.
- **Real Blender.** Write the product scene of `craft/techniques/blender-scenes.md`, build it, then `scene3d.render --frames 120 --fps 30 --width 1080 --height 1080`: exit 0, 3 checks pass, `ffprobe` shows 120 frames at 1080x1080; `device` names the GPU.
- **Page.** `mycs version add <deliverable> --asset <glb>`, serve, open at a phone and a desktop size: the review room shows the model in a 3D view that turns; the console has no CSP violation.

## Gotchas

- Eevee in background mode still needs a GPU context; on a Linux server without one, Blender falls back to a software renderer: `device` then names it (such as llvmpipe).
- Draco and KTX2 decoders load from a CDN that the page CSP refuses: a GLB with Draco meshes or KTX2 textures does not show. Blender's export uses neither by default.
