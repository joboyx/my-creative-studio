---
id: techniques/speech-to-text
kind: technique
title: Speech to text
verified: 2026-12-03
sources:
  - https://github.com/ml-explore/mlx-examples/tree/main/whisper
  - https://github.com/SYSTRAN/faster-whisper
  - https://huggingface.co/mlx-community/whisper-large-v3-turbo
  - mycs src/tools/transcribe.ts
---

# Speech to text

`speech.transcribe` writes the words with their start and end times; captions, clip plans and `video.search` read them. Run it once per source and reuse the transcript.

## Device and model

- `--device auto` (the default) runs MLX Whisper on an Apple GPU, faster-whisper on an NVIDIA GPU, else faster-whisper on the CPU. A GPU that cannot start falls back to the CPU; the asset settings record `backend`, `device`, `model` and, after a fall back, `device_note`.
- `--model auto` is `large-v3-turbo` on a GPU and `small` on the CPU. The first run of a model downloads it once to the Hugging Face cache: about 1.6 GB for `large-v3-turbo` on MLX, 480 MB for `small`.
- Both paths find the speech first (Silero voice activity detection) and skip the silence, so music beds and long pauses do not turn into made-up words.
- A long source is read and transcribed in windows of about 30 minutes, each ending in a pause, so memory does not grow with the length of the source (a multi-hour stream needs no split by hand).
- Measured on a 30-minute talk on Apple silicon: 58 s on the GPU (`large-v3-turbo`) against about 3.5 minutes on the CPU (`small`), under the same machine load. The two transcripts differ in 1.8% of the words (word error rate between them); word starts match within 0.1 s for 91% of the words and within 0.25 s for 95%.
- On one machine, keep one device for all transcripts of a job: the two models spell names and numbers a little differently.

## Check

`covers-source` passes when the transcript has words and the last word ends inside the source; a word past the end means the times are wrong. Its value is the share of the source the speech covers. Under 50% the evidence says the source has little speech (gameplay, music, a short clip window): the check still passes, but there is little to cut or caption, so pick clip moments from the picture and the sound, not only the words. Read the transcript where a cut or a caption depends on a word: names, numbers and words next to music are the usual errors. Give `--language` when you know it; detection reads only the first 30 s of speech.
