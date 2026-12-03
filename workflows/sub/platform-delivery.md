---
name: platform-delivery
summary: Deliver each approved 9:16 version per platform preset with its spec checks, then end the run
capabilities: [deliver.platform]
craft: [stages/w6-delivery, techniques/two-pass-loudness, techniques/encoding]
---

# Platform delivery

Run after the user passed the final gate (sub-workflow `review-rounds`). Read `mycs craft show W6` first.

```sh
mycs stage W6
mycs run deliver.platform --source <version_id> --platform <platform> --deliverable <deliverable>
mycs status
mycs end
```

- Run `deliver.platform` once for each deliverable and each platform the user picked (`reels`, `shorts`, `tiktok`: 9:16 presets). It sets the loudness, encodes to the preset and checks the file, and prints `"delivered":"deliver/<platform>/<deliverable>.mp4"`.
- Exit 3 `delivery_blocked` with "failed its checks": the platform file missed a spec (most often `loudness`: speech with sharp peaks cannot reach −14 LUFS under the −1 dBTP peak limit; `mycs craft show techniques/two-pass-loudness`). Nothing went to `deliver/`, and the failed file ships nowhere, so it does not block the other deliverables. Do not change the thresholds. Tell the user which deliverable, platform, check and value, deliver the others, and write it to the feed with `mycs say`. The user decides: leave that one out, or change the threshold in their settings themselves.
- Exit 3 `final_missing`: the user has not passed the final gate. Go back to it: `mycs gate open final --title "<question>"`, then `mycs wait`. Exit 3 `gate_open`: a gate still waits for the user; ask them, or `mycs wait`.
- `mycs end` exit 0 closes the run. Tell the user where the files are: `deliver/<platform>/`.

An output that is not a 9:16 platform file (a 16:9 master, a still, an audio file) has no delivery preset yet (capability `deliver.file`): the approved version in `renders/<deliverable>/` is the file. Say so in the final gate's `--detail` and tell the user its path when the run ends.
