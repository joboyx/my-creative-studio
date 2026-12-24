# Third-party notices

my-creative-studio includes code adapted from, and files copied from, the projects below. Each adapted source file names its upstream file in a comment at the top and says how it was modified.

## OpenMontage

- Source: https://github.com/calesthio/OpenMontage
- License: AGPL-3.0, the same license as this project. The full text is in [LICENSE](LICENSE).

| File                            | Adapted from (OpenMontage path)                                                      |
| ------------------------------- | ------------------------------------------------------------------------------------ |
| `src/core/accel.ts`             | `lib/render_profile.py`                                                              |
| `src/tools/motion/render.ts`    | `lib/render_profile.py` (the hardware encode)                                        |
| `src/tools/scene-detect.ts`     | `tools/analysis/scene_detect.py`                                                     |
| `src/tools/subject-path.ts`     | `tools/video/auto_reframe.py`                                                        |
| `src/tools/paid/fal.ts`         | `tools/fal_media.py`                                                                 |
| `src/tools/audio/mix.ts`        | `tools/audio/audio_mixer.py`                                                         |
| `src/tools/audio/clean.ts`      | `tools/audio/audio_enhance.py`                                                       |
| `src/tools/sources/archives.ts` | `tools/video/stock_sources/nasa.py`, `wikimedia.py`, `pexels.py`, `pixabay_video.py` |
| `python/transcribe.py`          | `tools/analysis/transcriber.py`                                                      |
| `python/subjects.py`            | `tools/analysis/face_tracker.py`                                                     |
| `python/image_tools.py`         | `tools/enhancement/bg_remove.py`, `tools/enhancement/upscale.py`                     |
| `python/beats.py`               | `.agents/skills/music-to-video/scripts/analyze-beatgrid.py`                          |
| `python/blender/build.py`       | `tools/graphics/templates/blender-world-runtime.py`                                  |
| `python/blender/render.py`      | `tools/graphics/templates/blender-world-runtime.py`                                  |

## IBM Plex Sans

- Source: https://github.com/IBM/plex
- Used in: `data/fonts/ibm-plex-sans/` (unchanged copies of the TrueType files that caption rendering draws with)
- License: SIL Open Font License 1.1. The full text is in [`data/fonts/ibm-plex-sans/OFL.txt`](data/fonts/ibm-plex-sans/OFL.txt).

## Demo reel media

`docs/media/reel.mp4` and `docs/media/hero.webp` were made with Blender and ffmpeg from the sources below, the clips and checks of one mycs run, and captures of the studio page.

### "Encryption" by JMHBM (Beat Mekanik)

- Source: https://freemusicarchive.org/music/beat-mekanik/single/encryption/
- Used in: the music of `docs/media/reel.mp4`
- License: CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/)
- Changes: cut to 50 seconds, rearranged, and mixed with sound effects
- Credit: "Encryption" by JMHBM (Beat Mekanik), CC BY 4.0, edited

### sfx-kit and SFXMint sound effects

- Sources: https://github.com/wyzowl/sfx-kit, https://sfxmint.com/sounds/cinematic-boom-01 and https://sfxmint.com/sounds/office-camera-08
- Used in: the sound effects of `docs/media/reel.mp4`
- License: CC0 1.0 (https://creativecommons.org/publicdomain/zero/1.0/)

### NASA "STEMonstrations: Chemistry in Space"

- Used in: footage in `docs/media/reel.mp4`
- Terms: NASA media, which generally is not subject to copyright in the United States, used under the NASA media guidelines (https://www.nasa.gov/nasa-brand-center/images-and-media/). The use does not imply NASA endorsement.
- Credit: NASA
