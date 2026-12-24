---
name: motion
summary: Title cards, lower thirds, end cards and kinetic type from Remotion code, previewed live and rendered with checks
capabilities: [motion.preview, motion.render]
craft: [techniques/remotion, principles/typography]
---

# Motion from code

Read [references/motion-and-3d.md](../../skills/my-creative-studio/references/motion-and-3d.md) of the skill and `mycs craft show techniques/remotion` before the first line of code.

```sh
mycs motion init <name>
mycs run motion.preview --code work/motion/<name> --composition <id> --deliverable <deliverable> --props work/motion/<name>/props.json
mycs run motion.render --code work/motion/<name> --composition <id> --deliverable <deliverable> --props work/motion/<name>/props.json
```

- `mycs motion init <name>` writes a 9:16 title card project to `work/motion/<name>/`. Edit its `src/*.tsx`, `src/compositions.tsx` and `props.json`; set the composition size to the deliverable's aspect (1080×1920 for 9:16, 1920×1080 for 16:9, 1080×1080 for 1:1).
- Put every text, colour and time the user may change in `props.json`, so a note changes data, not code.
- A preview is a version, so the page plays it at once. Before the first one there is nothing to see: say what you do (`mycs work start "Animating the title" --part <deliverable>`, then `mycs work end <work>`), and name the scene the code is for with `--part <plan row id>` when the plan has one.
- Preview after each change; render only when the user is happy with the preview. Never run `npx remotion render` yourself.
- When a motion command fails with `Remotion is not ready`, ask the user, then run `mycs motion install` (about 250 MB, once per machine; free for individuals and companies of up to 3 people).

## Type and timing

- Hold any text on screen at least as long as it takes to read it twice: about 0.3 s per word, never under 1.5 s.
- Keep text inside the safe zone of the platform (for 9:16: 14% from the top, 20% from the bottom, 6% left, 12% right).
- One idea per card; two type sizes at most; a contrast of at least 4.5:1 against what is behind the text (`mycs craft show principles/typography`).
- A lower third sits in the lower third of the frame, left-aligned, in for 3 to 5 s. When the video also has burned-in captions, put the captions at `top` (sub-workflow `captions`).
