---
id: techniques/sounds-and-memes
kind: technique
title: Sound effects, memes and music for a moment
verified: 2026-12-27
sources:
  - https://dankmachine.com/developers/
  - https://dankmachine.com/terms
  - https://sfx.soupup.ai/llms.txt
  - https://greenscreen.soupup.ai/llms.txt
  - https://huggingface.co/datasets/flreey/sfxmint-cc0-sound-effects
  - https://incompetech.com/music/royalty-free/
---

# Sound effects, memes and music for a moment

`source.search` finds a sound effect (`sfx`), a green screen meme clip (`meme`) or music (`music`) for a moment you describe. It is free and needs no key. Nothing is downloaded until you pick a result.

## Search and get

```sh
mycs run source.search --kind sfx --query "he brags, then loses at once" --job fail,punchline
mycs run source.get --search <asset_id> --pick 1
```

- **Say what happens, not the name of a sound:** "he waits for applause and nobody claps", not "cricket sound". A sound you know by name works too.
- **Name the job.** You understand the scene; the search only matches words. With no job it guesses from the words, and `notes` in the result says when it could not.
- `--region` is the viewers' country (`US` when not given), or `WORLD`. It keeps what they understand: their language, or no speech. Plays are worldwide, so never call a result "number 1" in a country.
- Results come best first, and few good ones beat a full list. An empty list means that nothing fits: use other words, or leave the moment alone.

| The moment needs      | Jobs                                                                                  |
| --------------------- | ------------------------------------------------------------------------------------- |
| Expectation           | `build` · `tension` · `reveal` · `warning`                                            |
| A joke                | `punchline` · `fail` · `awkward` · `mock-sad` · `suspicious` · `laugh`                |
| A big reaction        | `shock` · `win` · `celebrate` · `hype` · `dance` · `entrance` · `angry` · `money`     |
| Feeling               | `sweet` · `sad` (music or silence, never a joke sound)                                |
| Action                | `chase` · `fight` · `sneak`                                                           |
| Editing               | `transition` · `time-skip` · `interrupt` · `freeze` · `text` words appear · `explain` |
| Music under a stretch | `bed-calm` · `bed-tense` · `bed-hype` · `bed-funny`                                   |

## Rights

- `--rights cleared` (the default) keeps CC0, free licences and CC BY. CC BY music needs its credit line in the post; `source.get` prints it as a notice.
- **Most memes people know have unverified rights.** The owner or a platform can claim or block a video that uses one. Tell the user, and pass `--rights any` only when they accept that. The `licence` check of such a file stays `not_run`, and the rights log names it.
- Never download a catalogue in bulk: take one picked file at a time.

## Choose like an editor

1. An effect must do something: mark the hit, fill an awkward gap, carry a cut, show what someone thinks. No job, no effect.
2. Spend little: at most 3 effects and 1 meme clip in a Short. A moment that is already strong gets none.
3. Never cover the words. Put the effect in the gap after the line.
4. Known beats clever: a viewer must get it at once, so prefer many plays.
5. A result is matched by words and plays; nobody listened to it for you. Read its `about`, and look at its length and hit after the download.

## Put it in the edit

- **Effect:** the asset's settings hold `hit_s`, the second of its loudest hit. In the mix spec (`techniques/mixing-and-ducking`), set `at` to the second of the moment minus `hit_s`, so the hit lands on the moment and not the start of the file. When that is below 0, set `at` to 0 and `from` to the difference.
- **Meme clip:** `key_filter` in its settings is the ffmpeg filter that removes the green. Many are 360p, so show them small or for a short time.

## The user's own shelf

A user can keep their own picks in `sounds/shelf.json` of the studio home. They rank first and show `on_shelf`, `use_when` and `avoid_when`. The file is private to the user, and the studio ships none:

```json
{
  "items": [
    {
      "ref": "pack:kit/whoosh.wav",
      "kind": "sfx",
      "name": "Whoosh",
      "jobs": ["transition"],
      "use_when": "a cut to another place",
      "avoid_when": "a quiet scene",
      "fresh": "evergreen",
      "regions": ["*"]
    }
  ]
}
```

`ref` is the `id` of a search result. `fresh` is `new`, `current`, `evergreen`, `aging` or `dated`; a dated item drops down the list. `regions` lists countries, or `*` for all.
