---
# Adapted from OpenMontage skills/creative/sound-design.md (AGPL-3.0); modified: condensed into
# mix levels, music choice and effect timing.
id: principles/sound-design
kind: principle
title: Sound design and the mix
verified: 2026-12-03
sources:
  - OpenMontage skills/creative/sound-design.md
  - https://www.w3.org/WAI/WCAG21/Understanding/low-or-no-background-audio.html
  - https://tech.ebu.ch/docs/r/r128.pdf
---

# Sound design and the mix

Viewers forgive a weak picture before weak sound. The voice must always be clear; everything else serves it.

## Levels (relative to speech)

| Layer              | Level                                                            |
| ------------------ | ---------------------------------------------------------------- |
| Speech             | the reference                                                    |
| Music under speech | 18–20 dB lower; up between lines                                 |
| Effects            | 6 dB or more below speech                                        |
| Final mix          | −14 LUFS social, −16 voice-only (`techniques/two-pass-loudness`) |

- Duck music 6 to 12 dB when speech starts; cut 2 to 4 kHz on the music to clear the speech band.
- Set the level on a phone speaker last: if the voice gets lost there, it is lost for most viewers.

## Music

- Instrumental under any voice; lyrics fight the words.
- Tempo to the job: calm 60–80 BPM, explainer 90–110, upbeat 120–140.
- An even track under speech; save the build and the drop for a part with no voice.
- Start music on the first frame for short-form; never a silent lead-in.
- Licence for every track in the rights log.

## Effects

- A whoosh starts 10 to 20 ms before the visual change and peaks on it; 0.2 to 0.5 s long.
- Pops and clicks for text and UI under 0.2 s, quiet.
- One effect per change at most. Effects on every cut become noise.

## Room and continuity

- A room-tone or ambience bed under the whole piece hides edits; silence between lines sounds broken.
- One bed across generated clips; never each clip's own sound (`techniques/image-to-video-chaining`).
- No sound jumps at cuts: level, tone and background stay steady across a cut unless the scene changes.

## Check

Listen to the whole piece once on headphones and once on a phone speaker: speech clear, no clipping, no pumping, no jumps at cuts.
