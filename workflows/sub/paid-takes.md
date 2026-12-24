---
name: paid-takes
summary: Price the concept, lock the promise at the concept-and-budget gate, then generate paid takes per slot with checks
craft:
  - stages/w1-concept
  - stages/w3-production
  - techniques/video-prompting
  - techniques/image-to-video-chaining
  - principles/ai-look
---

# Paid takes

Every paid generation goes through this part: the price at W1, the user's pass at `concept-and-budget`, the locked promise, then takes in W3. Read [references/paid-calls.md](../../skills/my-creative-studio/references/paid-calls.md) of the skill and `mycs craft show W1` first. A `quick` run makes no paid call (`size_quick`), and a run at $0 makes none either (`over_budget`): tell the user the price, then relay the budget they give (`mycs budget set <usd> --by user`) before you open the gate below.

## W1: price and promise

```sh
mycs stage W1
mycs models video.generate --json
```

- Pick the model per capability from `mycs models <capability> --json` (`image.generate`, `video.generate`, `speech.generate`). Before you pick, read its engine note: the model entry names it in `craft` (`mycs craft show <note>`). A provider with no key is in `hidden`; tell the user which variable adds it, never pick around it in silence.
- Cost: per slot, the takes you plan (count 2 per slot: about half of first takes miss) times the model's worst case. Add the paid voice and music. Put the total and the per-slot sum in the concept document and in the gate question.
- Show 2 or 3 concepts on a `full` run, one on `standard`: each a one-line idea, the look (style frames: one `image.generate` still per concept, after the user said yes to spending on them, or reference images the user gave), the sound plan, the cost.

Put the concepts on the page before the gate: `work/concepts.json` holds `{"concepts": [{"id": "night-ferry", "title": "The night ferry", "pitch": "...", "sound": "...", "cost_usd": 6.4}]}`, 1 to 3 of them, and each style frame is worth a look as soon as it exists.

```sh
mycs doc put concepts concepts --file work/concepts.json --title Concepts
mycs show <style_frame_id> --title "<concept>: the look"
mycs promise lock --provider <provider> --model <model id> --length <s> --format <format> --motion "<motion>"
mycs gate open concept-and-budget --title 'Make <concept> for about $<cost>?' --detail "<model, takes per slot, total>"
mycs wait
```

The promise holds the provider, model, length, format and motion. Any later swap reopens the gate (`promise_swapped`).

## W3: takes per slot

The slot is the id of the plan row the take is for, so each take shows under its part as soon as it is made.

```sh
mycs stage W3
mycs run image.generate --model <model id> --prompt "<what the frame shows>" --aspect <aspect> --slot <slot>
mycs run video.generate --model <model id> --prompt "<what happens>" --image <keyframe_id> --seconds <s> --slot <slot>
mycs run frames.contact --source <take_id> --count 4
mycs check record --asset <take_id> --kind looked --name framing --verdict pass --note "<what you saw>"
```

- Make the keyframe still first, then the motion from it (image to video): the still fixes the look and the character, and a still costs far less than a video take. `mycs craft show techniques/image-to-video-chaining` for shot-to-shot continuity.
- Write each prompt with the structure of `mycs craft show techniques/video-prompting`: subject, action, camera, light, style, in that order; one action per shot.
- Look at every take (a contact sheet) before the next paid call. Check it against the plan row and `mycs craft show principles/ai-look` (melting hands, drifting faces, text that is not text, plastic skin). Reject a failed take: `mycs asset status <take_id> reject`.
- Two failed takes of one slot stop production (`production_stopped`): ask the user, do not try a third.
- Tell the user each reserved cost from stderr (`paid_call`), and the spend so far at each gate (`mycs status`).
