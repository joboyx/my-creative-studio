---
name: voiceover
summary: Write a speakable script, generate the voice per line, and prove its timing with a transcript
capabilities: [speech.generate, speech.transcribe, speech.design, audio.mix]
craft: [principles/pacing, principles/sound-design, techniques/mixing-and-ducking]
---

# Voiceover

The voice is the clock of a narrated piece: picture cuts follow it. Write and time it in W2, record it in W3. A paid voice needs the user's pass at `concept-and-budget` first (sub-workflow `paid-takes`).

## Script (W2)

- Write for the ear: short sentences, one idea each, active verbs, numbers as they are said ("three in ten", not "30%"). Read each line aloud in your head; a line you would stumble on, rewrite.
- Time it: about 150 spoken words per minute for calm narration, 170 for an upbeat promo, 130 for a careful tutorial. A 30 s script holds about 75 words. Cut words before you speed the voice up.
- Write the script as a Markdown table in `work/script.md`, one row per line: the line id (`line-1`), the words, the shot or scene it covers and its seconds, so the picture can follow it. Say that you write it (`mycs work start "Writing the script"`, then `mycs work end <work>`), and put it on the page: `mycs doc put script script --file work/script.md --title Script`.
- Names, brand words and terms: spell them as they are said in the line given to the voice; keep the written form for the captions.

## Voice (W3)

When no stock voice fits the brief, design one first (paid, like a take): the description and a sample line make a voice on the provider account, and its id is `settings.voice_id` of the asset record. Listen to the sample before you use the voice for the script.

```sh
mycs run speech.design --model <model id> --prompt "<age, accent, tone, pace>" --text "<a sample line of the script>" --slot voice
```

```sh
mycs models speech.generate --json
mycs run speech.generate --model <model id> --text "<one line or paragraph>" --voice <voice id> --slot <line id>
mycs run speech.transcribe --source <speech_id>
```

- The slot is the id of the plan row (`<line id>` when each line is a row), so the page plays each take under its part.
- One take per line or short paragraph, so a fix costs one line, not the whole script. Use one voice and one model for the whole piece.
- The transcript of each take proves it: every word said, nothing added, the length you planned. A take whose transcript misses a word or runs more than 10% over its slot fails: record it (`mycs check record --asset <speech_id> --kind measured --name script_match --verdict fail --note "<what differs>"`), reject it, and try once more with the line rewritten.
- Leave 0.3 to 0.6 s of air between lines and a longer pause at a change of topic; the edit sets the final gaps.
- Music under a voice sits about 15 to 20 dB below it (`mycs craft show principles/sound-design`). Mix the takes with the music in one spec (`mycs craft show techniques/mixing-and-ducking`): each take a `voice` track at its time, the bed a `music` track that ducks under speech. `mycs run audio.mix --spec work/mix.json --slot mix` writes the voice track that the picture or the delivery uses.
