# The kit

The kit holds what the film is made from and the repo cannot carry: footage, sounds and one finished mycs job. The scripts read it and never change it, except `talk_wall.py` and `effects.py`, which make parts of it again. Keep a copy of the folder on the machine of whoever maintains the film.

| Path                         | What                                                                                                                                          |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `job/chemistry-in-space/`    | A finished mycs project (workflow `clips`, budget $0): three clips from a NASA talk, 17 versions, one user note on clip-3 v9, answered in v12 |
| `foot/*V.mp4`                | Pieces of the finished clips, upright: `earthV`, `marsV`, `flameV`, `ballV`; `v9` to `v12` are the close-up of clip-3 in those versions       |
| `foot/*W.mp4`                | Wide pieces: the talk (`marsW`, `flameW`, `ballW`, `blueW`, `molW`), a motion preview (`motionW`) and a 3D turn (`turnW`)                     |
| `tex/*.png`                  | Stills for the 3D scenes; `talk.png` is the whole talk as a wall of 60 frames (`uv run scripts/talk_wall.py`)                                 |
| `sound/music/encryption.mp3` | The music                                                                                                                                     |
| `sound/fx/raw/`              | CC0 recordings                                                                                                                                |
| `sound/fx/*.wav`             | The effects, made from them and tuned to the music (`uv run scripts/effects.py`)                                                              |
| `typing.json`                | The film frame of each letter of the first prompt                                                                                             |

The two `uv run` commands need `MYCS_FILM_KIT` and `MYCS_FILM_OUT`.

The job ran in two parts. The first part made the clips, up to version 9 of clip-3. The second part was added for this film: the user's note, and versions 10 to 12 that the studio made from it.

## Sources and licences

| Source                                                                                                                 | Terms                                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| NASA, "STEMonstrations: Chemistry in Space" (images.nasa.gov)                                                          | [NASA media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/): credit NASA, no NASA logo, no implied endorsement, no recognisable faces |
| ["Encryption" by JMHBM (Beat Mekanik)](https://freemusicarchive.org/music/beat-mekanik/single/encryption/)             | CC BY 4.0: the credit stays on the last card, in the README and in `THIRD_PARTY_NOTICES.md`                                                                 |
| [sfx-kit](https://github.com/wyzowl/sfx-kit), [SFXMint](https://sfxmint.com) (`cinematic-boom-01`, `office-camera-08`) | CC0 1.0                                                                                                                                                     |

## Use another job

A new job is worth it when the workflow changed so much that this one no longer looks like a mycs run.

1. Run a free job on public or licensed media, through the skill as a user would, up to a version that needs a change.
2. Write the note on the studio page yourself, at the moment it is about. Let the agent make the next version and answer the note.
3. End the run, copy the project folder to `job/` in the kit, and set `job`, `talk`, `marks`, `posters` and `note` in `film.json`.
4. Cut the new pieces for `foot/` from its versions at the sizes the old ones have (`ffprobe`).
5. Replace every other fact of the old job. `film.mjs check` compares only the numbers and the note, so go through this list by hand:
   - `film.json`: the numbers in `titles`, `soften`, `wide`, and the number of letters in `typing`
   - `scenes.py`, `s5`: the version numbers, the verdicts and the quote of the reviewer
   - `scenes.py`, `s6`: the lengths of the clips
   - `scenes.py`, `s3t`: which frames of the wall light up (`SEL`)
   - `talk_wall.py`: the parts that keep their colour, and which frames are blurred
   - `footage.py` with `circles.json`: the pieces of the match cut
   - `page.mjs`: the pictures that the scenes need (`needed`)
