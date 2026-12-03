// Adapted from OpenMontage tools/video/auto_reframe.py (AGPL-3.0); modified: one main subject per
// sample (face, then person, then the salient area), smoothing that restarts at each cut and
// caps the pan speed, a crop window placed in the safe zone, and a measured subject_in_frame.
import { z } from 'zod';

/**
 * One subject the helper found on a sampled frame: its kind and box in source pixels.
 */
export const subjectBox = z.object({
  kind: z.enum(['face', 'person', 'salient']),
  x: z.number(),
  y: z.number(),
  w: z.number().nonnegative(),
  h: z.number().nonnegative(),
  score: z.number(),
});

/**
 * What `python/subjects.py` writes: the source size and rate, and the subjects of each sampled
 * frame (`t` in seconds).
 */
export const subjectFile = z.object({
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  fps: z.number().positive(),
  duration_s: z.number().nonnegative(),
  samples: z.array(z.object({ t: z.number().nonnegative(), subjects: z.array(subjectBox) })),
});

/**
 * The subjects of a video.
 */
export type SubjectFile = z.infer<typeof subjectFile>;

/**
 * A subject box.
 */
export type SubjectBox = z.infer<typeof subjectBox>;

const KIND_ORDER = ['face', 'person', 'salient'] as const;

/**
 * The main subject of one frame: the largest face, else the largest person, else the salient
 * area; undefined when there is none.
 */
export function mainSubject(subjects: readonly SubjectBox[]): SubjectBox | undefined {
  for (const kind of KIND_ORDER) {
    const found = subjects
      .filter((subject) => subject.kind === kind)
      .sort((a, b) => b.w * b.h - a.w * a.h)[0];
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * A point of the subject path: the time and the subject centre in source pixels.
 */
export interface PathPoint {
  /**
   * The time in seconds.
   */
  t: number;
  /**
   * The horizontal centre in source pixels.
   */
  x: number;
  /**
   * The vertical centre in source pixels.
   */
  y: number;
}

/**
 * How the subject path is smoothed: the window of the centred moving average in seconds, and the
 * fastest the crop may pan, in source pixels per second.
 */
export interface Smoothing {
  /**
   * The moving average window in seconds.
   */
  window_s: number;
  /**
   * The fastest pan in source pixels per second.
   */
  max_speed: number;
}

/**
 * The smoothed subject path: the centre of the main subject of each sample (a sample with none
 * keeps the last centre, or the frame centre before the first), averaged over `window_s` and
 * capped at `max_speed`, each restarting at a cut (`cuts`, seconds), so the crop jumps with the
 * picture at a cut instead of panning across it.
 */
export function smoothPath(
  subjects: SubjectFile,
  cuts: readonly number[],
  smoothing: Smoothing,
): PathPoint[] {
  let last: { x: number; y: number } = { x: subjects.width / 2, y: subjects.height / 2 };
  const raw = subjects.samples.map((sample) => {
    const main = mainSubject(sample.subjects);
    if (main !== undefined) last = { x: main.x + main.w / 2, y: main.y + main.h / 2 };
    return { t: sample.t, ...last };
  });
  const segment = (t: number) => cuts.filter((cut) => cut <= t).length;
  const half = smoothing.window_s / 2;
  const averaged = raw.map((point) => {
    const near = raw.filter(
      (other) => Math.abs(other.t - point.t) <= half && segment(other.t) === segment(point.t),
    );
    return {
      t: point.t,
      x: near.reduce((sum, other) => sum + other.x, 0) / near.length,
      y: near.reduce((sum, other) => sum + other.y, 0) / near.length,
    };
  });
  const capped: PathPoint[] = [];
  for (const point of averaged) {
    const before = capped.at(-1);
    if (before === undefined || segment(before.t) !== segment(point.t)) {
      capped.push(point);
      continue;
    }
    const most = smoothing.max_speed * (point.t - before.t);
    const step = (from: number, to: number) => from + Math.max(-most, Math.min(most, to - from));
    capped.push({ t: point.t, x: step(before.x, point.x), y: step(before.y, point.y) });
  }
  return capped;
}

/**
 * The path value at time `t`: linear between the two points around it, the first or last point
 * outside them; a cut between two points holds the earlier point up to the cut.
 */
export function pathAt(path: readonly PathPoint[], t: number, cuts: readonly number[]): PathPoint {
  const first = path[0];
  if (first === undefined) throw new Error('the subject path is empty');
  const after = path.findIndex((point) => point.t >= t);
  if (after === -1) return { ...(path.at(-1) as PathPoint), t };
  if (after === 0) return { ...first, t };
  const a = path[after - 1] as PathPoint;
  const b = path[after] as PathPoint;
  const cut = cuts.find((value) => value > a.t && value <= b.t);
  if (cut !== undefined) return t < cut ? { ...a, t } : { ...b, t };
  const f = b.t === a.t ? 0 : (t - a.t) / (b.t - a.t);
  return { t, x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
}

/**
 * The crop window size for an aspect: the largest `aw`:`ah` window of the source, on even pixels.
 */
export function cropSize(
  source: { width: number; height: number },
  aspect: { width: number; height: number },
): { w: number; h: number } {
  const even = (value: number) => Math.floor(value / 2) * 2;
  const wide = source.width * aspect.height >= source.height * aspect.width;
  return wide
    ? { w: even((source.height * aspect.width) / aspect.height), h: even(source.height) }
    : { w: even(source.width), h: even((source.width * aspect.height) / aspect.width) };
}

/**
 * Where the subject sits inside the crop, as fractions of its width and height: the centre of
 * the safe zone (the frame less the margins platform buttons and text cover).
 */
export interface SafeZone {
  /**
   * The margins as fractions: top and bottom of the height, left and right of the width.
   */
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/**
 * The top-left corner of the crop window that puts the subject centre `point` at the centre of
 * the safe zone, kept inside the source, on even pixels.
 */
export function cropAt(
  point: { x: number; y: number },
  crop: { w: number; h: number },
  source: { width: number; height: number },
  safe: SafeZone,
): { x: number; y: number } {
  const anchorX = safe.left + (1 - safe.left - safe.right) / 2;
  const anchorY = safe.top + (1 - safe.top - safe.bottom) / 2;
  const clamp = (value: number, most: number) => Math.min(Math.max(value, 0), most);
  const even = (value: number) => Math.round(value / 2) * 2;
  return {
    x: even(clamp(point.x - crop.w * anchorX, source.width - crop.w)),
    y: even(clamp(point.y - crop.h * anchorY, source.height - crop.h)),
  };
}

/**
 * The `subject_in_frame` measure: of the samples with a main subject, the share whose subject
 * centre lies inside the safe zone of the crop window at that time. Returns the share (1 when no
 * sample has a subject) and the counts.
 */
export function subjectInFrame(
  subjects: SubjectFile,
  windowAt: (t: number) => { x: number; y: number },
  crop: { w: number; h: number },
  safe: SafeZone,
): { share: number; inside: number; total: number } {
  let inside = 0;
  let total = 0;
  for (const sample of subjects.samples) {
    const main = mainSubject(sample.subjects);
    if (main === undefined) continue;
    total++;
    const corner = windowAt(sample.t);
    const cx = main.x + main.w / 2 - corner.x;
    const cy = main.y + main.h / 2 - corner.y;
    if (
      cx >= crop.w * safe.left &&
      cx <= crop.w * (1 - safe.right) &&
      cy >= crop.h * safe.top &&
      cy <= crop.h * (1 - safe.bottom)
    ) {
      inside++;
    }
  }
  return { share: total === 0 ? 1 : inside / total, inside, total };
}
