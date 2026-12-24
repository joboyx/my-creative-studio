---
name: platform-delivery
summary: Deliver each approved 9:16 version once for all its platform presets with their spec checks, any other file and the rights log, then end the run
capabilities: [deliver.platform, deliver.file]
craft:
  [stages/w6-delivery, techniques/two-pass-loudness, techniques/encoding, techniques/delivery-files]
---

# Platform delivery

Run after the final gate passed (sub-workflow `review-rounds`): by the user, or at once on a free job. Read `mycs craft show W6` first.

```sh
mycs stage W6
mycs run deliver.platform --source <version_id> --platform tiktok,reels,shorts --deliverable <deliverable>
mycs status
mycs end
```

- `<deliverable>` is the id in the plan: an entry of its `deliverables`, or the row id when each row is a finished file. Under that name the page counts it as delivered.
- Run `deliver.platform` once for each deliverable, with every platform the user picked in one `--platform` (`reels`, `shorts`, `tiktok`: 9:16 presets with the same size and loudness target). It writes one file that meets the strictest spec of them all, records it as delivered for each platform, and prints `"delivered":"deliver/reels+shorts+tiktok/<deliverable>.mp4"`. Do not ask the user about a copy per platform. Deliver per platform (one run per `--platform`) only when the specs conflict: the tool then fails and names the field.
- Delivery copies the approved file when it meets the spec: a stream that meets it is copied with no encode, and only what is off spec is encoded (most often the sound: loudness, AAC bit rate). The settings record `video_stream` and `audio_stream` as `copied` or `encoded`, and what was off spec.
- With several deliverables, run them side by side: one `mycs batch` job per deliverable.
- With the setting `"intermediates": "prores"`, `mycs end` removes the run's ProRes intermediates (the clips and caption renders that only fed the delivery) and prints the space it freed as `intermediates`; the page keeps playing their H.264 previews. The setting `"keep_intermediates": true` keeps them.
- Exit 3 `delivery_blocked` with "failed its checks": the platform file missed a spec (most often `loudness`: speech with sharp peaks cannot reach −14 LUFS under the −1 dBTP peak limit; `mycs craft show techniques/two-pass-loudness`). Nothing went to `deliver/`, and the failed file ships nowhere, so it does not block the other deliverables. Do not change the thresholds. Tell the user which deliverable, platform, check and value, deliver the others, and write it to the feed with `mycs say`. The user decides: leave that one out, or change the threshold in their settings themselves.
- Exit 3 `final_missing`: the user has not passed the final gate. Go back to it: `mycs gate open final --title "<question>"`, then `mycs wait`. Exit 3 `final_stale`: the run changed after the user's pass (the message lists what); open the final gate again with the changes in the question, then `mycs wait`. Exit 3 `gate_open`: a gate still waits for the user; ask them, or `mycs wait`.
- `mycs end` exit 0 closes the run. Tell the user where the files are: the `deliver/` folder of each delivery, such as `deliver/reels+shorts+tiktok/`.

An output that is not a 9:16 platform file goes through `deliver.file` under the same rules (`mycs craft show techniques/delivery-files`): a master at any aspect (`mycs run deliver.file --kind video --source <version_id> --deliverable <deliverable>`), a still (`--kind image`), an audio file (`--kind audio`), subtitles of a cut (`--kind subtitles --source <subtitles_id> --video <version_id>`, where `<subtitles_id>` is the version that `mycs run subtitles.make --source <transcript_id> --video <version_id> --deliverable <deliverable>-subtitles` made before the final gate). Deliver the rights log last, before `mycs end`: `mycs run deliver.file --kind rights --deliverable rights-log`.

When the user asks for the edit in a desktop editor, run `mycs export --deliverable <deliverable>` (add `--bundle` when the folder moves to another computer) and tell them what the `formats` field says each file drops. When the user turned on the upload add-on and says go for a delivered file, run `mycs upload <delivered_id> --to youtube --title "<their title>" --by user` before `mycs end`, and give them the `url` it prints.
