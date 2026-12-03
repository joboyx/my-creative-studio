---
# Adapted from OpenMontage skills/creative/typography.md, skills/creative/short-form.md and
# skills/core/subtitle-sync.md (AGPL-3.0); modified: the caption rules of the mycs caption tools.
id: techniques/word-highlight-captions
kind: technique
title: Word-highlight captions
verified: 2026-12-03
sources:
  - https://www.w3.org/TR/WCAG21/#contrast-minimum
  - https://partnerhelp.netflixstudios.com/hc/en-us/articles/217350977-English-USA-Timed-Text-Style-Guide
  - OpenMontage skills/creative/typography.md
  - OpenMontage skills/creative/short-form.md
  - OpenMontage skills/core/subtitle-sync.md
  - mycs data/checks/social-9x16.json
---

# Word-highlight captions

Most short-form viewers start with the sound off. Captions carry the hook; the highlighted word keeps the eye on the line.

## In mycs

`captions.make` turns the transcript words into short lines on the clip timeline and checks them (`within_clip`, `min_on_screen`, `chars_per_line`, `safe_zone`); `captions.burn` draws them with the spoken word highlighted. Burn only when all four `captions.make` checks pass. A failed `min_on_screen` almost always means the cut starts or ends mid-sentence: move the in or out point to a sentence bound, not the caption.

## Rules

- **Words from the transcript, times from the words.** Never retype or paraphrase what was said; fix a misheard word in the transcript, then make the plan again.
- **Short lines.** At most 24 characters a line on 9:16 (the check profile), 1 or 2 lines, broken at a phrase bound ("in the morning / we left"), never between an article and its noun. `captions.make` breaks after a sentence end first, then after a clause end (a comma, semicolon, colon or dash), so one caption does not show the end of one sentence and the start of the next ("the lesson. Small forces,").
- **On screen long enough.** At least 0.8 s a line; about 13 to 21 characters a second is readable. A line may stay up into the silence after it.
- **In the safe zone.** Clear of the top 14%, the bottom 20% and the right 12% of a 1080×1920 frame, where the platform buttons sit. Lower-centre, above the bottom band, is the usual place.
- **Off the face.** Captions must not cover the mouth or eyes. When the speaker is low in frame, move the captions above, or reframe.
- **Contrast.** White bold sans-serif with a dark outline or shadow, or a 70 to 80% black box: at least 4.5:1 against the frame. Check on the brightest frame of the clip.
- **One style per batch.** The pilot's font, size, colour and position for every clip.
- **Highlight one thing.** One highlight colour for the spoken word; no second colour for keywords unless the brief asks, or the eye has no rest.

## Look before you ship

Make a contact sheet of the captioned version (`frames.contact --count 3` or more) and check: every line readable, inside the frame, not on the face, the highlight on the right word at that time. Record it as a `looked` check named `captions`.
