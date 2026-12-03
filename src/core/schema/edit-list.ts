import { z } from 'zod';
import { assetId } from './ids.js';

/**
 * A CSS hex colour such as `#0b0d12`.
 */
const hexColour = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'must be a hex colour such as #0b0d12');

/**
 * How a clip starts after the clip before it: `cut` (no overlap), `crossfade` (the two clips mix
 * over `duration` seconds) or `dip` (through black over `duration` seconds). The two clips
 * overlap by `duration` for a crossfade or a dip, so the timeline gets shorter by that much.
 */
export const editTransition = z.strictObject({
  type: z.enum(['cut', 'crossfade', 'dip']),
  duration: z.number().nonnegative().default(0),
});

/**
 * A transition into a clip.
 */
export type EditTransition = z.infer<typeof editTransition>;

/**
 * The fields every clip of an edit list shares: the transition into it from the clip before
 * (none on the first clip), the gain of its own sound in dB, and a label for the timeline view.
 */
const clipCommon = {
  transition: editTransition.optional(),
  level_db: z.number().default(0),
  label: z.string().min(1).optional(),
};

/**
 * A stretch `in`–`out` (seconds) of a video asset.
 */
export const editVideoClip = z.strictObject({
  asset: assetId,
  in: z.number().nonnegative(),
  out: z.number().positive(),
  ...clipCommon,
});

/**
 * A still image asset held for `duration` seconds, such as a title card made as an image.
 */
export const editImageClip = z.strictObject({
  asset: assetId,
  duration: z.number().positive(),
  ...clipCommon,
});

/**
 * A title card the tool draws: `title` (and an optional smaller `subtitle`) centred on a plain
 * `background`, in `color`, held for `duration` seconds. It has no sound.
 */
export const editTitleClip = z.strictObject({
  title: z.string().min(1),
  subtitle: z.string().min(1).optional(),
  duration: z.number().positive(),
  background: hexColour.default('#0b0d12'),
  color: hexColour.default('#f5f5f4'),
  ...clipCommon,
});

/**
 * One clip of an edit list: a video stretch, a still image or a drawn title card.
 */
export const editClip = z.union([editVideoClip, editImageClip, editTitleClip]);

/**
 * One clip of an edit list.
 */
export type EditClip = z.infer<typeof editClip>;

/**
 * An image (a PNG with transparency, such as a lower third or a logo) over the picture from
 * `start` to `end` seconds of the timeline, faded in and out over `fade` seconds. It covers the
 * whole frame unless `box` places it: left and top edge and width in pixels of the frame (the
 * height keeps the image's aspect).
 */
export const editOverlay = z.strictObject({
  asset: assetId,
  start: z.number().nonnegative(),
  end: z.number().positive(),
  fade: z.number().nonnegative().default(0),
  box: z
    .strictObject({ x: z.number().int(), y: z.number().int(), width: z.number().int().positive() })
    .optional(),
});

/**
 * One sound track under the clips, such as music or a voice: the stretch `in`–`out` of an audio
 * or video asset (to its end when `out` is not given), placed at `start` seconds of the
 * timeline, at `level_db`, faded in and out over `fade_in` and `fade_out` seconds. It ends at the
 * end of the timeline at the latest.
 */
export const editTrack = z.strictObject({
  asset: assetId,
  start: z.number().nonnegative().default(0),
  in: z.number().nonnegative().default(0),
  out: z.number().positive().optional(),
  level_db: z.number().default(0),
  fade_in: z.number().nonnegative().default(0),
  fade_out: z.number().nonnegative().default(0),
  label: z.string().min(1).optional(),
});

/**
 * One sound track under the clips.
 */
export type EditTrack = z.infer<typeof editTrack>;

/**
 * An edit list: the file that `mycs run video.assemble` renders into a version. The clips play in
 * order at `size` and `fps`; a clip of another size fills the frame (`fit: cover`, cropped) or
 * fits inside it on black (`fit: contain`). The overlays go over the picture and the tracks are
 * mixed under the clips' own sound. It is kept as an asset, so the edit can be rendered again or
 * exported.
 */
export const editList = z.strictObject({
  $schema: z.string().optional(),
  size: z.strictObject({
    width: z.number().int().positive().multipleOf(2),
    height: z.number().int().positive().multipleOf(2),
  }),
  fps: z.number().positive().max(120),
  fit: z.enum(['cover', 'contain']).default('cover'),
  clips: z.array(editClip).min(1),
  overlays: z.array(editOverlay).default([]),
  tracks: z.array(editTrack).default([]),
});

/**
 * An edit list, with its defaults filled in.
 */
export type EditList = z.infer<typeof editList>;

/**
 * One clip on the timeline of an edit list: where it starts and ends (seconds), how long it is,
 * and the transition into it.
 */
export interface TimelineClip {
  /**
   * The index of the clip in the list.
   */
  index: number;
  /**
   * The start on the timeline in seconds.
   */
  start: number;
  /**
   * The end on the timeline in seconds.
   */
  end: number;
  /**
   * The length of the clip in seconds.
   */
  length: number;
  /**
   * The transition into the clip: `cut` for the first clip.
   */
  transition: EditTransition;
}

/**
 * The length of a clip in seconds: `out - in` for a video stretch, else its duration.
 */
export function clipLength(clip: EditClip): number {
  return 'in' in clip ? clip.out - clip.in : clip.duration;
}

/**
 * Places the clips of an edit list on its timeline: each clip starts where the one before ends,
 * less the overlap of a crossfade or dip into it. Returns the clips and the total length in
 * seconds. Throws when a transition is longer than a clip it joins, or a stretch ends before it
 * starts, naming the clip.
 */
export function editTimeline(list: EditList): { clips: TimelineClip[]; duration: number } {
  const clips: TimelineClip[] = [];
  let end = 0;
  list.clips.forEach((clip, index) => {
    const length = clipLength(clip);
    if (!(length > 0)) throw new Error(`clip ${index + 1} ends before it starts`);
    const given = clip.transition ?? { type: 'cut' as const, duration: 0 };
    const transition =
      index === 0 || given.type === 'cut' ? { type: given.type, duration: 0 } : given;
    if (index === 0 && given.type !== 'cut') {
      throw new Error('clip 1 has a transition, but no clip comes before it');
    }
    if (given.type !== 'cut' && !(given.duration > 0)) {
      throw new Error(`the ${given.type} into clip ${index + 1} needs a duration above 0`);
    }
    const before = clips[index - 1];
    if (before !== undefined && transition.duration >= Math.min(before.length, length)) {
      throw new Error(
        `the ${transition.type} into clip ${index + 1} (${transition.duration} s) is not shorter than the clips it joins`,
      );
    }
    const start = end - transition.duration;
    end = start + length;
    clips.push({ index, start, end, length, transition });
  });
  return { clips, duration: end };
}
