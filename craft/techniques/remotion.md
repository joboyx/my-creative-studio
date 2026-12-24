---
# Adapted from OpenMontage skills/core/remotion.md (AGPL-3.0); modified: rewritten for the mycs
# motion tools (motion.preview, motion.render, projectFile), with the 9:16 safe zones of the
# social-9x16 check profile and patterns for title cards, lower thirds, captions over video and
# kinetic type.
id: techniques/remotion
kind: technique
title: 'Remotion: motion from code'
verified: 2026-12-05
sources:
  - https://www.remotion.dev/docs/
  - https://www.remotion.dev/license
  - OpenMontage skills/core/remotion.md
  - mycs data/checks/social-9x16.json
---

# Remotion: motion from code

Remotion draws each frame of a video with React. You write the composition as code in a motion project; the studio shows it live on the page and renders it to a checked video.

## Write code, or call a tool

| Step                                                        | How                                                                                                     |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Make a motion project                                       | `mycs motion init <name>` (writes `work/motion/<name>/` with a 9:16 title card, its props and a font)   |
| Change what the video shows                                 | Edit the code directly: `src/*.tsx`, `src/compositions.tsx`, `props.json`                               |
| Show it to the user before a render                         | `mycs run motion.preview` (a build of 1 s or less; the review room plays it live as a version)          |
| Make the video                                              | `mycs run motion.render` (bundle, render in a headless browser, encode, check, record the next version) |
| Cut, trim or burn captions into a video that already exists | ffmpeg tools (`video.cut`, `captions.burn`), not Remotion                                               |

Never run `npx remotion render` yourself: the render steps (bundle, browser, encode, checks) are brittle, and only `motion.render` records the version and its checks.

## Rules of the frame

- **Every motion comes from the frame number.** Use `useCurrentFrame()` with `interpolate()` or `spring()`. CSS animations, CSS transitions and `animate-*` classes do not render: the render draws frames out of order.
- **Clamp `interpolate()`**: pass `{ extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }`, or a value runs past its end.
- **`useVideoConfig().durationInFrames` is the length of the composition, not of the `<Sequence>` you are in.** Pass a scene's length as a prop when its timing depends on it.
- **No randomness that changes per call.** Use `random('seed')` from `remotion`, so the preview and the render show the same frames.
- **Media through `projectFile()`.** Bring a file in with `mycs asset add`, then use its asset path: `<OffthreadVideo src={projectFile('assets/source/as_….mp4')} />`. `src/media.ts` resolves it for the preview and for the render. Fonts may be imported (`import bold from '../fonts/….ttf'`); they go into the bundle.
- **No picture or sound file in the project folder.** A render whose props name no asset is the run's own work (licence `own`, made from the project folder), so the rights log passes. A picture or sound file in the folder, such as an imported logo, has no licence record: the output keeps the licence `unknown`, the tool prints a notice, and the rights log fails. Bring it in with `mycs asset add` and name it in the props.
- **Name every media file in the props.** Give each video, image and sound in `props.json` by its asset path (`assets/<tool>/<asset id>.<ext>`, or a version as `renders/<deliverable>/v<N>.<ext>`) or by its asset id (`as_…`), never hard-coded in the code. `motion.preview` and `motion.render` record each asset the props name as a parent, so the render takes its licences and the rights log (`deliver.file --kind rights`) can trace it to its sources. A path or id in the props that names no asset of the project fails the step.
- **Sound with cuts or mutes is baked first.** Remotion sets `<Audio volume>` once per frame (33 ms at 30 fps): a fade steps and clicks on a loud bed, and a mute starts up to a frame late. Bake the cuts and mutes into one WAV with `audio.mix` (`techniques/mixing-and-ducking`, "Baked clip sound"), name it in the props, and play it at volume 1 from frame 0. Never animate `volume` for a fade or a mute.
- **Set every media key in each props file.** Remotion merges the props file over the composition's `defaultProps`. A props file that leaves out a key that the defaults set (such as `sound`) plays the defaults' file; `motion.preview` and `motion.render` record the assets of the merged props as parents. `motion.render` compares the render's sound with the sound files the props file names (`sound-source` check: median cross-correlation of its 3 s stretches at least 0.5) and names the props it took from the defaults when it fails. With no sound file in the merged props, the check passes on a silent render and fails on a render with sound, since that sound comes from a file no props entry names.
- **Never start or end on black.** A black stretch of 0.1 s or more fails the `black_frames` check. Start on the background colour.
- **Length:** `durationInFrames` = seconds × fps. `motion.render` checks that the file is as long, within one frame.

## 9:16 safe zones

Platform buttons, captions and the profile name cover parts of a 1080x1920 frame. Keep text and faces inside the safe area (the `social-9x16` check profile):

| Edge   | Keep clear | Pixels at 1080x1920 |
| ------ | ---------- | ------------------- |
| Top    | 14%        | 269                 |
| Bottom | 20%        | 384                 |
| Left   | 6%         | 65                  |
| Right  | 12%        | 130                 |

The scaffold's `TitleCard.tsx` has these as `SAFE`; copy that block to a new component.

## Patterns

**Title card.** The scaffold's `TitleCard`: letters rise on a spring one after another (`spring({ frame: frame - index * 1.2, fps })`), an underline grows, the subtitle fades in. Change `props.json` for the text and colours; change the code for the motion.

**Lower third.** A name and a role in the bottom-left of the safe area, in for about 4 s:

```tsx
const inOut = interpolate(frame, [0, 12, 108, 120], [0, 1, 1, 0], {
  extrapolateLeft: 'clamp',
  extrapolateRight: 'clamp',
});
<div
  style={{
    position: 'absolute',
    left: 0.06 * width,
    bottom: 0.2 * height + 40,
    opacity: inOut,
    transform: `translateX(${(1 - inOut) * -60}px)`,
  }}
>
  <div style={{ fontSize: 64, fontWeight: 700 }}>{name}</div>
  <div style={{ fontSize: 40, opacity: 0.8 }}>{role}</div>
</div>;
```

Wrap it in `<Sequence from={30} durationInFrames={120}>` to place it in time.

**Captions over video.** Transcribe first (`mycs run speech.transcribe`), then pass the words with their times as props, and show the words of the current time over the video:

```tsx
<AbsoluteFill>
  <OffthreadVideo src={projectFile(video)} />
  <div
    style={{
      position: 'absolute',
      left: 0.06 * width,
      right: 0.12 * width,
      bottom: 0.2 * height,
      textAlign: 'center',
      color: '#ffffff',
      // A dark outline keeps white text readable on a bright frame.
      textShadow: '0 0 12px rgba(0,0,0,0.9), 0 4px 6px rgba(0,0,0,0.9)',
    }}
  >
    {words
      .filter((word) => word.start_s <= frame / fps && frame / fps < word.end_s + 0.6)
      .slice(-4)
      .map((word) => (
        <span key={word.start_s} style={{ fontSize: 72, fontWeight: 700, marginRight: 18 }}>
          {word.text}
        </span>
      ))}
  </div>
</AbsoluteFill>
```

Set the composition's `durationInFrames` from the video length (`mycs run video.probe`). The video's own sound plays in the render. Look at a frame of the render on the brightest part of the video (`mycs run frames.contact`): the words must read there too.

**Kinetic type.** One word or short phrase at a time, each on its own `<Sequence>`, with a scale spring for the hit:

```tsx
{
  lines.map((line, index) => (
    <Sequence key={index} from={index * 20} durationInFrames={20}>
      <Hit text={line} />
    </Sequence>
  ));
}
// In Hit: const pop = spring({ frame: useCurrentFrame(), fps, config: { damping: 10 } });
// style={{ transform: `scale(${interpolate(pop, [0, 1], [0.6, 1])})` }}
```

Keep about 3 words a second at most, so it can be read.

## Preview, notes, render

1. `mycs run motion.preview --code work/motion/<name> --composition <id> --deliverable <name> --props work/motion/<name>/props.json`. A build error names the file and the line; fix it and run again. The page plays the new version at once; it says "live preview, not rendered".
2. The user pins notes on the preview on the page, like on a video (at a time, or on a region). A free job does not wait for them: its gates pass at once, unless the user set one to ask. Change the code or the props, preview again, and answer each note with `mycs note reply`.
3. `mycs run motion.render` with the same flags makes the next version, an MP4, with its checks: `duration`, `size`, `black_frames`, `audio`, `sound-source`. A failed check: fix the code, render again, reject the failed version.

A render takes about as long as the video plays (a 3 s card: about 10 s). Render once the user is happy with the preview, not for each change.

## Install

The studio does not ship Remotion. `mycs doctor` shows `Remotion (motion)`. When it is not installed, ask the user first: `mycs motion install` downloads about 250 MB once per machine (Remotion, React, esbuild and a headless browser) into the studio home's `cache/remotion/`. Remotion is free for individuals and for companies of up to 3 people; a larger company needs a company licence (https://www.remotion.dev/license).
