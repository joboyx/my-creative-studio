---
name: transcribe
summary: Turn the speech of a source into a transcript with word times, the timing source of cuts and captions
capabilities: [speech.transcribe]
craft: [stages/w2-pre-production]
---

# Transcribe

The transcript is the timing source of every later step: in and out points, captions, the pace of a dub or a voiceover. Make it once per source, in W2.

## Before you start

- `mycs doctor` shows `✓ uv`. Without uv there is no transcript: give the user the fix line that `mycs doctor` prints, and stop the steps that need it.
- The first `speech.transcribe` downloads the speech model once (about 500 MB for `small`). Tell the user before you start it.
- `speech.transcribe` prints nothing until it ends; it takes about a tenth of the source's length on a laptop CPU (about 3 min for a 30 min talk). Give it a command timeout longer than that, or run it as a background command and wait for it to end: a tool that stops a command after 2 min stops the transcript too.

## Steps

```sh
mycs run speech.transcribe --source <source_id> --language <code>
```

- Leave out `--language` when you do not know the language. Save the `asset_id` of the transcript (`<transcript_id>`) and read the transcript file at the printed `path`.
- For a long transcript, print one segment a line: `jq -r '.segments[] | "\(.start)\t\(.end)\t\(.text)"' <path>`, and the word times: `jq -r '.segments[].words[] | "\(.start)\t\(.end)\t\(.word)"' <path>`.
- The transcript has segments with word times: `segments[{start, end, text, words[{start, end, word}]}]`. Take times from the words, not the segments: a segment can hold a long pause.
- A transcript alone does not show on the page. Tell the user what it holds: `mycs show --text "<how long, who speaks, what it is about>" --title "The transcript is ready"`.
- A source with no speech (music only, a test pattern, ambient sound) gives no words. Then there are no captions and no transcript-based cuts: tell the user and plan the cuts from the picture (`frames.contact`) instead.
- Check the transcript against the speech before you rely on it: names, numbers and brand words are the usual misses. Note each wrong word in the brief's `must_keep` or the plan; a caption shows the word as the transcript has it.
