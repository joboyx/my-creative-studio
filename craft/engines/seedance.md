---
# Adapted from OpenMontage skills/creative/prompting/seedance-prompting.md (AGPL-3.0); modified:
# cut down to Seedance 1 Lite on Replicate (no audio), with the limits of the mycs model list.
id: engines/seedance
kind: engine
title: Seedance video (ByteDance)
verified: 2026-12-03
models: [replicate-seedance-1-lite]
sources:
  - https://replicate.com/bytedance/seedance-1-lite
  - OpenMontage skills/creative/prompting/seedance-prompting.md
  - OpenMontage skills/creative/chained-clip-continuity.md
  - mycs data/models.json
---

# Seedance video (ByteDance)

Text to video, or image to video from a first frame. The preferred image-to-video model of the list: proven with a real 5 s 480p call. No sound track: plan the sound separately.

## Limits

- `--seconds` 4 to 12, `--resolution` 480p, 720p or 1080p, 24 fps. Cost per second rises with resolution ($0.018 at 480p, $0.072 at 1080p).
- With `--image`, the model takes the aspect of the image and ignores `--aspect`. Make the start frame in the target aspect (9:16 for social) before the call.
- The reservation allows 1 s over the asked length; the settlement uses the seconds Replicate billed.

## Prompt

Seedance follows camera language and shot lists literally. Write, in this order, and leave out what does not matter:

1. Shot and framing: `medium close-up, slight low angle`.
2. Camera move, one only: `slow dolly-in`, `static`, `handheld with micro-shake`, `arc left`.
3. Subject: the 3 to 6 visual facts that must not change (hair, clothes, colour, size).
4. Action: one beat per sentence, in time order. With `--image`, describe only what moves; the frame already shows the rest.
5. Setting, then one lighting idea, then style and grade.

- Multi-shot in one call: `Shot 1 (wide, static): … Shot 2 (close-up, rack focus): …`. Repeat the subject's facts word for word in every shot; "the same man" loses the identity.
- Prompt length: 80 to 150 words for an insert, up to about 300 for a hero shot.
- Name the visual cause, not the mood: "rain on the window, a single warm lamp" instead of "cosy".

## Known failures

- Four or more actions in one shot: motion falls apart. Split into shots or calls.
- Text, logos and signs inside the clip render wrong. Add text later (Remotion or captions).
- The first frames of an image-to-video clip are softer than the start image and settle after about 8 frames. A hard cut onto them flickers: see `techniques/image-to-video-chaining`.

## Cost tips

- Find the shot at 480p and 5 s (about $0.09), then make the keeper at 720p or 1080p with the same prompt and `--seed`.
- Two failed takes of one slot stop production: change the prompt between takes, not only the seed.
