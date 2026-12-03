---
# Adapted from OpenMontage skills/creative/typography.md (AGPL-3.0); modified: condensed into
# type rules for video at 1080 px wide.
id: principles/typography
kind: principle
title: Typography on video
verified: 2026-12-03
sources:
  - OpenMontage skills/creative/typography.md
  - https://www.w3.org/TR/WCAG21/#contrast-minimum
  - https://easings.net/
---

# Typography on video

Text on video is read in passing, on a phone, over a moving picture. Make it big, short, steady and high-contrast.

## Size and fit (1080 px wide frame)

| Text           | Size                              | Words or characters                      |
| -------------- | --------------------------------- | ---------------------------------------- |
| Title          | 60–90 px                          | 3–5 words                                |
| Body, callouts | 40–60 px                          | 30 characters a line, 3 lines at most    |
| Captions       | 42 px or more                     | see `techniques/word-highlight-captions` |
| Lower third    | name 48–60 px bold, role 36–44 px | one line each                            |

Nothing under 40 px. Keep text inside the title-safe area (80% of the frame) and, on 9:16, out of the platform bands (`techniques/reframe-9x16`).

## Fonts

- One or two families per video: a bold display face for titles and a plain sans-serif for the rest. Sans-serif holds up in motion and at small sizes.
- A title at least 50% larger than the body, so the order is clear at a glance.
- Script and decorative faces only for a hero title, never for words that move or that must be read fast.
- Use fonts with a licence that allows embedding in video (the studio ships OFL fonts in `data/fonts/`).

## Time on screen

- About 13 characters a second, at least 1 s per line; a title card 3 to 6 s.
- After the entrance animation ends, hold still long enough to read.
- Entrance 0.3 to 0.5 s with an ease-out (fast start, soft landing); exit faster with an ease-in. Never linear: it looks mechanical.

## Contrast

At least 4.5:1 against the frame behind it: white on a dark box (70–80% black), or white with a 2–4 px dark outline. A drop shadow alone fails on busy frames.

## Check

Check every word for spelling, the brightest frame behind each text for contrast, and the text at phone size on a contact sheet.
