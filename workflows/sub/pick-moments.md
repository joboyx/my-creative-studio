---
# The selection craft (standalone test, reject list, batch rules) is adapted from OpenMontage
# skills/pipelines/clip-factory/script-director.md and scene-director.md, and the length targets
# from skills/creative/short-form.md (AGPL-3.0); modified.
name: pick-moments
summary: Rank the moments of a transcript and set their in and out points on sentence bounds
capabilities: [frames.contact]
craft: [principles/story-and-hooks, principles/pacing]
---

# Pick the moments

Pick from the transcript (sub-workflow `transcribe`), and check the picture with a contact sheet: `mycs run frames.contact --source <source_id> --count 6`. Read `mycs craft show principles/story-and-hooks` first.

## Rank

- **Read the whole transcript first.** Rank moments by quality, not by their place in the source. Spread the picks over the source, and mix calm and lively moments.
- **Standalone test.** A viewer who saw nothing else must follow the moment. Reject or widen a moment that opens on "so", "and", "this", "he" or "that" pointing back; that needs earlier context; that has a long lead-in before the point; or that stops before the payoff.
- **A good hook** lands in the first 1 to 3 s: a bold claim, a question, a surprising number, a conflict, or the result first. No greeting, no throat-clearing, no "as I said". If the strongest line comes 10 s in, start the moment on it.
- **Reject** a moment with crosstalk or music over the speech (its captions fail), a moment the brief excludes, a moment shorter than 10 s or longer than the platform cap, and a moment that overlaps another pick.

Reading and ranking is slow work by hand, so say it, and show the ranking before you write the plan: one line per moment with its time, its first words, a score from 1 to 10 and the reason, also for the ones you drop.

```sh
mycs work start "Ranking the moments"
mycs doc put card moments --file work/moments.md --title "The moments, best first"
mycs work end <work>
```

## Length per platform

| Platform | Aim for | Upper limit in this studio |
| -------- | ------- | -------------------------- |
| `reels`  | 15–30 s | 180 s                      |
| `shorts` | 15–60 s | 180 s                      |
| `tiktok` | 21–34 s | 600 s                      |

Stay inside the user's length range first; use the "aim for" column when the user gave none. One moment can go to every platform the user picked when its length suits all of them.

## In and out points on sentence bounds

- `in_s`: the `start` of the first word of the opening sentence, minus 0.15 s (but not before the `end` of the word before it).
- `out_s`: the `end` of the last word of the closing sentence, plus 0.3 s (but not past the `start` of the next word). Word ends often fall up to 0.25 s early, so the pad keeps the last syllable.
- A sentence ends at a word that ends with `.`, `?` or `!`, or before a pause of 0.6 s or more. Never cut inside a sentence: a cut mid-sentence leaves a caption line that fails `min_on_screen`.
- Take `in_s` and `out_s` from the word times, not the segment times: a segment can hold a long pause (applause after "Now,"), and a moment that opens on it loses its hook. Start on the first word after such a pause.
- A source with no speech: pick by the picture (the contact sheet) and the user's times, and say so in the plan.
