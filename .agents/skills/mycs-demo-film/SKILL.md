---
name: mycs-demo-film
description: 'Make the README demo reel and its loop (docs/media/reel.mp4 and hero.webp) again from the current studio page. Use when the studio page, the story or the name changed and the demo video shows the old one, or when someone asks for a new demo video.'
---

# Make the demo film

The film is 50 s, 1920x1080, 25 frames per second: 3D scenes in Blender, real footage, and photos of the real studio page, cut to music. `scripts/film.mjs` runs every step. `film.json` holds the words, the times, the sounds and the job; the scripts hold the pictures.

Needs: Blender 5, ffmpeg, `uv`, `cwebp` and `webpmux` (package `webp`), a checkout that passes `npm run setup:check`, and the **kit** ([references/kit.md](references/kit.md)): the footage, the sounds and the demo job, about 2.5 GB, which are not in the repo.

## Make it again after the page changed

```bash
export MYCS_FILM_KIT=<kit folder> MYCS_FILM_OUT=<work folder>
npm run build
node .agents/skills/mycs-demo-film/scripts/film.mjs doctor page
```

1. Look at the pictures in `<work folder>/page/`. The `page` step plays the log of the demo job back into this checkout's page and photographs its parts, so a new design shows up here by itself. When it stops on a missing element, the page's test ids changed: fix the locator in `page.mjs`.
2. Draft the scenes that show the page, half size, every sixth frame, about a minute: `film.mjs render --draft --scenes s3c,s4,s5`. Look at the frames in `<work folder>/draft/` and fix the scene.
3. Render at full size, in the background: `film.mjs render` (about 40 minutes on an M5 Pro; `--scenes s3c,s4,s5` when only the page changed and the other scenes are still in the work folder).
4. `film.mjs footage sound finish sheet`, then look at `sheet-final.jpg` and at single frames in `film-final/`.
5. `film.mjs encode hero check`. Every line must say `ok`.
6. Watch `reel.mp4` once with sound and once without. Judge it against **The bar**.
7. `film.mjs install` copies both files to `docs/media/`. Update what describes them: the alt text of the loop and the line under it in `README.md`, and `THIRD_PARTY_NOTICES.md` when a source changed.

## Where to change what

| Change                                      | Edit                                                                                                                                                                                            |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Words on screen, their place and time       | `titles` in `film.json`                                                                                                                                                                         |
| A sound, its time or level                  | `cues` in `film.json`: `[effect, dB against the music, anchor]`                                                                                                                                 |
| The flash on a beat                         | `hits` in `film.json`; one beat is 12 frames                                                                                                                                                    |
| What the README loop shows                  | `hero` in `film.json`, ranges of film frames                                                                                                                                                    |
| Which moments of the job the page shows     | `marks` in `film.json`: the page is photographed after the first event that matches, in order; never between a `work.start` and its `work.end`, since the page would call that old work stopped |
| The note that is typed                      | `note` in `film.json`; it must be a real note of the job, since the page shows it later as sent and answered                                                                                    |
| The moment a clip shows, and faces to blur  | `posters` and `soften` in `film.json`                                                                                                                                                           |
| A 3D scene                                  | its function in `scenes.py` (the table below)                                                                                                                                                   |
| Glow, grain, the match cut, the water scene | `finish.py`; the match cut's circles are in `circles.json`                                                                                                                                      |
| The parts of the music                      | `PLAN` in `sound.py`                                                                                                                                                                            |

| Film frames | Scene  | Shows                                                       |
| ----------- | ------ | ----------------------------------------------------------- |
| 0-96        | `s1`   | The prompt is typed                                         |
| 96-192      | `s2`   | The letters m, y, c and s land on the beat                  |
| 192-240     | `s3t`  | "Your agent finds 3 clips.": the talk as a wall of frames   |
| 240-288     | `s3a`  | "Make.": takes play inside the m                            |
| 288-360     | finish | The match cut: circle after circle from the talk            |
| 360-384     | `s3b`  | Out of the letter                                           |
| 384-480     | `s3c`  | The flight past Clips, Captions, Motion and 3D              |
| 480-672     | `s4`   | "You watch.", the Now page; "You decide.", the note is sent |
| 672-864     | `s5`   | "Check.": the noted version fails, the new one passes       |
| 864-960     | `s6`   | "Ship.": the finished clips                                 |
| 960-1008    | finish | The near silence, with the numbers of the job               |
| 1008-1250   | `s8`   | The letters join into the logo; name, address and credits   |

## The bar

- Something moves and can be read within 1.5 s.
- A stranger can say what the studio does after one viewing without sound.
- Every cut and hit is on a beat, and its sound is within 2 frames.
- No clipped, overlapping or unreadable text; the main words read at 900 px wide.
- Loudness near -14 LUFS, no clipping.
- **No recognisable face** in any frame, also not small in a background panel: look at every piece of footage from its first frame to its last.
- The README loop starts on a readable frame and stays under 2.6 MB.
- **Only what is true:** real page, real clips, real numbers of the job in the kit. Do not draw a screen, and do not show a step that the job did not have.
- Public media: no private names, folders or hosts on screen. The page shows a folder path in its hand-over text; keep that part out. Credits for the music and the footage stay on the last card.

Ask someone who has not seen it (or a fresh agent with the frames and the film) to score it against these lines before you install it.

## Traps

- Blender exits 0 when the script fails, so `film.mjs` looks for the `DONE` line and prints the log.
- Fast moves show separate copies instead of blur when a scene has too few motion blur steps: raise them in `BLUR` in `scenes.py`, only for those frames.
- The Now page shows a contact sheet for a video that has one, so `posters` has no effect on that tile; use `soften` when it shows a face (`head`: left, top, width and height as shares of the tile). Blur only the head: a tile that is blurred as a whole looks like a failed load.
- Two Blender processes are the most that help on one GPU.
