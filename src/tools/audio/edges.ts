import type { ToolCheckResult } from '../../core/tools/contract.js';
import { round3 } from '../measure.js';
import { FLOOR_DB } from './levels.js';

/*
 * The cuts and mutes of a track at sample precision, and the checks that measure them on the
 * written file: the `edges` check (each join of segments against the sound bed around it) and
 * the `mutes` check (each muted range at its level from its first sample).
 */

/**
 * The window of the edge measurements, in seconds: short enough to see a step that a video frame
 * (33 ms) would hide, long enough to hold a few periods of a low bed.
 */
export const EDGE_WINDOW_S = 0.01;

/**
 * How many windows of bed each side of a join reads, outside its fade: 100 ms.
 */
const BED_WINDOWS = 10;

/**
 * How far the level step across a join may go past the largest step the bed itself makes between
 * two windows next to each other, in dB.
 */
export const STEP_MARGIN_DB = 3;

/**
 * How far under its bed the window next to a join must be to count as a fade's dip, in dB. A
 * linear fade that ends at the join is at least 4.8 dB under its bed in the last 10 ms (a fade of
 * 10 ms; 14 dB for the default 30 ms); a hard cut stays at the bed's level.
 */
export const DIP_DB = 3;

/**
 * A level under which a side of a join has nothing to step from, in dBFS.
 */
const SILENT_DB = -80;

/**
 * How far over its target a window of a mute may be, in dB.
 */
export const MUTE_TOLERANCE_DB = 0.5;

/**
 * One join of two segments on the written file, in samples.
 */
export interface Join {
  /**
   * The first sample of the segment after the join.
   */
  at: number;
  /**
   * The length of the fade out before the join.
   */
  fadeBefore: number;
  /**
   * The length of the fade in after the join.
   */
  fadeAfter: number;
}

/**
 * What one band of the file does at one join, in dB.
 */
export interface BandStep {
  /**
   * The level of the 10 ms window that ends at the join.
   */
  before_db: number;
  /**
   * The level of the 10 ms window that starts at the join.
   */
  after_db: number;
  /**
   * The step between the two.
   */
  step_db: number;
  /**
   * The level of the 100 ms of bed before the fade out.
   */
  bed_before_db: number;
  /**
   * The level of the 100 ms of bed after the fade in.
   */
  bed_after_db: number;
  /**
   * The largest step the bed makes between two windows next to each other, on either side.
   */
  bed_step_db: number;
  /**
   * True when the join passes: the step is within the bed's own step plus `STEP_MARGIN_DB`, or
   * both windows next to the join dip under their beds (a fade).
   */
  pass: boolean;
}

/**
 * The measure of one join: the full band, and the band above the low notes (a second
 * difference), where a hard cut in a steady tone shows as a click.
 */
export interface JoinStep {
  /**
   * Where the join is on the file, in seconds.
   */
  at_s: number;
  /**
   * The full band.
   */
  full: BandStep;
  /**
   * The high band.
   */
  high: BandStep;
}

/**
 * A muted range on the written file, with its gain.
 */
export interface MuteRange {
  /**
   * The first muted sample.
   */
  start: number;
  /**
   * The sample after the last muted one.
   */
  end: number;
  /**
   * The gain inside the range, in dB.
   */
  db: number;
}

/**
 * What one mute measured: its first window and the window most over its target.
 */
export interface MuteDepth {
  /**
   * Where the range starts on the file, in seconds.
   */
  start_s: number;
  /**
   * Where the range ends on the file, in seconds.
   */
  end_s: number;
  /**
   * The asked gain in dB.
   */
  db: number;
  /**
   * The level of the first 10 ms window of the range, with the mute.
   */
  first_db: number;
  /**
   * The level of the same window without the mute.
   */
  first_dry_db: number;
  /**
   * How far the worst window is over its target (the level without the mute plus `db`, never
   * under silence), in dB; 0 when no window is over.
   */
  over_db: number;
  /**
   * Where the worst window starts, in seconds.
   */
  over_at_s: number;
}

/**
 * The gain of a set of mutes at time `t` (seconds of the asset) as an ffmpeg expression: each
 * mute is at its gain from its first sample to its last, with a linear ramp of `ramp_ms` before
 * and after it. The edges are snapped to the sample grid of `rate`, so the first sample of a
 * range is already at its gain.
 */
export function muteExpression(
  mutes: readonly { from: number; to: number; db: number; ramp_ms: number }[],
  rate: number,
): string {
  const at = (seconds: number) => (Math.round(seconds * rate) / rate).toFixed(9);
  return mutes
    .map(({ from, to, db, ramp_ms }) => {
      const ramp = ramp_ms / 1000;
      const dip = (1 - 10 ** (db / 20)).toFixed(9);
      const start = (Number(at(from)) - ramp).toFixed(9);
      const end = (Number(at(to)) + ramp).toFixed(9);
      return `(1-${dip}*clip(min((t-${start})/${ramp},(${end}-t)/${ramp}),0,1))`;
    })
    .join('*');
}

/*
 * The RMS level in dBFS of `samples[start, end)`, `FLOOR_DB` for silence or an empty span.
 */
function levelDb(samples: Float32Array, start: number, end: number): number {
  const from = Math.max(0, start);
  const to = Math.min(samples.length, end);
  if (to <= from) return FLOOR_DB;
  let sum = 0;
  for (let i = from; i < to; i++) sum += (samples[i] ?? 0) ** 2;
  const mean = sum / (to - from);
  return mean > 0 ? Math.max(FLOOR_DB, 10 * Math.log10(mean)) : FLOOR_DB;
}

/*
 * The second difference of the samples: a high-pass (+12 dB an octave) that leaves a steady low
 * bed near silence and shows the click of a cut in it.
 */
function highBand(samples: Float32Array): Float32Array {
  const out = new Float32Array(samples.length);
  for (let i = 2; i < samples.length; i++) {
    out[i] = (samples[i] ?? 0) - 2 * (samples[i - 1] ?? 0) + (samples[i - 2] ?? 0);
  }
  return out;
}

/*
 * The levels of `BED_WINDOWS` windows in a row inside the file, going back from `end` or forward
 * from `start`.
 */
function bedLevels(samples: Float32Array, edge: number, size: number, back: boolean): number[] {
  const levels: number[] = [];
  for (let k = 0; k < BED_WINDOWS; k++) {
    const start = back ? edge - (k + 1) * size : edge + k * size;
    if (start < 0 || start + size > samples.length) break;
    levels.push(levelDb(samples, start, start + size));
  }
  return back ? levels.reverse() : levels;
}

/*
 * The power mean of levels in dB, `FLOOR_DB` for none.
 */
function meanDb(levels: readonly number[]): number {
  if (levels.length === 0) return FLOOR_DB;
  const power = levels.reduce((sum, level) => sum + 10 ** (level / 10), 0) / levels.length;
  return Math.max(FLOOR_DB, 10 * Math.log10(power));
}

/*
 * The largest step between two windows next to each other.
 */
function largestStep(levels: readonly number[]): number {
  let largest = 0;
  for (let i = 1; i < levels.length; i++) {
    largest = Math.max(largest, Math.abs((levels[i] ?? 0) - (levels[i - 1] ?? 0)));
  }
  return largest;
}

/*
 * One band at one join.
 */
function bandStep(samples: Float32Array, join: Join, size: number): BandStep {
  const before = levelDb(samples, join.at - size, join.at);
  const after = levelDb(samples, join.at, join.at + size);
  // The bed starts outside the fade, and never in the windows at the join.
  const bedBefore = bedLevels(samples, join.at - Math.max(join.fadeBefore, size), size, true);
  const bedAfter = bedLevels(samples, join.at + Math.max(join.fadeAfter, size), size, false);
  const bed = { before: meanDb(bedBefore), after: meanDb(bedAfter) };
  const bedStep = Math.max(largestStep(bedBefore), largestStep(bedAfter));
  const step = Math.abs(before - after);
  // A side dips when its window at the join is under its bed (a fade), or has nothing to hear.
  const dips = (edge: number, level: number) => edge <= level - DIP_DB || edge <= SILENT_DB;
  return {
    before_db: round1(before),
    after_db: round1(after),
    step_db: round1(step),
    bed_before_db: round1(bed.before),
    bed_after_db: round1(bed.after),
    bed_step_db: round1(bedStep),
    pass: step <= bedStep + STEP_MARGIN_DB || (dips(before, bed.before) && dips(after, bed.after)),
  };
}

const round1 = (value: number) => Math.round(value * 10) / 10;

/**
 * Measures each join of a file's mono samples. The rule: a join passes in a band when the level
 * step between the 10 ms window that ends at the join and the one that starts there is at most
 * the largest step the bed makes between two such windows next to each other (100 ms of bed
 * read on each side, outside the fades) plus `STEP_MARGIN_DB` (3 dB), or when both windows dip
 * at least `DIP_DB` (3 dB) under their own bed, which a fade to the join does. The high band (a
 * second difference) catches the click of a hard cut in a steady tone, which the full band hides.
 */
export function joinSteps(samples: Float32Array, rate: number, joins: readonly Join[]): JoinStep[] {
  const size = Math.max(1, Math.round(rate * EDGE_WINDOW_S));
  const high = highBand(samples);
  return joins.map((join) => ({
    at_s: round3(join.at / rate),
    full: bandStep(samples, join, size),
    high: bandStep(high, join, size),
  }));
}

/*
 * One band of one join in words.
 */
function describeBand(name: string, band: BandStep): string {
  return (
    `${name}: ${band.before_db} dB in the 10 ms before, ${band.after_db} dB after (step ` +
    `${band.step_db} dB; the bed steps up to ${band.bed_step_db} dB, beds ` +
    `${band.bed_before_db} / ${band.bed_after_db} dB, no dip)`
  );
}

/**
 * The `edges` check: every join of segments passes in both bands (`joinSteps`). Only the joins
 * are measured: the fade in of the first segment and the fade out of the last have nothing on
 * their other side to step from.
 */
export function edgesCheck(steps: readonly JoinStep[]): ToolCheckResult {
  if (steps.length === 0) {
    return { name: 'edges', verdict: 'pass', evidence: 'the mix joins no segments' };
  }
  const failed = steps.filter((step) => !step.full.pass || !step.high.pass);
  const largest = steps.reduce((most, step) =>
    step.full.step_db > most.full.step_db ? step : most,
  );
  return {
    name: 'edges',
    metric: 'joins with a step',
    value: failed.length,
    threshold: 0,
    verdict: failed.length === 0 ? 'pass' : 'fail',
    evidence:
      failed.length === 0
        ? `${steps.length} join${steps.length === 1 ? '' : 's'}; each steps no more than its bed plus ${STEP_MARGIN_DB} dB or dips into a fade (largest step ${largest.full.step_db} dB at ${largest.at_s} s)`
        : failed
            .map(
              (step) =>
                `join at ${step.at_s} s: ` +
                [
                  ...(step.full.pass ? [] : [describeBand('full band', step.full)]),
                  ...(step.high.pass ? [] : [describeBand('high band', step.high)]),
                ].join('; '),
            )
            .join(' | '),
  };
}

/**
 * Measures each mute on the mono samples of the muted tracks, `wet` with the mutes and `dry`
 * without them, in 10 ms windows from the first sample of the range. A window's target is the
 * dry level plus the mute's gain, never under `FLOOR_DB`.
 */
export function muteDepths(
  wet: Float32Array,
  dry: Float32Array,
  rate: number,
  ranges: readonly MuteRange[],
): MuteDepth[] {
  const size = Math.max(1, Math.round(rate * EDGE_WINDOW_S));
  return ranges.map((range) => {
    let over = Number.NEGATIVE_INFINITY;
    let overAt = range.start;
    for (let start = range.start; start < range.end; start += size) {
      const end = Math.min(range.end, start + size);
      const target = Math.max(FLOOR_DB, levelDb(dry, start, end) + range.db);
      const excess = levelDb(wet, start, end) - target;
      if (excess > over) {
        over = excess;
        overAt = start;
      }
    }
    const firstEnd = Math.min(range.end, range.start + size);
    return {
      start_s: round3(range.start / rate),
      end_s: round3(range.end / rate),
      db: range.db,
      first_db: round1(levelDb(wet, range.start, firstEnd)),
      first_dry_db: round1(levelDb(dry, range.start, firstEnd)),
      over_db: round1(Math.max(0, over)),
      over_at_s: round3(overAt / rate),
    };
  });
}

/**
 * The `mutes` check: every window of every mute is at most `MUTE_TOLERANCE_DB` over its target,
 * from the first sample of the range.
 */
export function mutesCheck(depths: readonly MuteDepth[]): ToolCheckResult {
  if (depths.length === 0) {
    return { name: 'mutes', verdict: 'pass', evidence: 'the mix mutes nothing' };
  }
  const failed = depths.filter((depth) => depth.over_db > MUTE_TOLERANCE_DB);
  const describe = (depth: MuteDepth) =>
    `${depth.start_s}–${depth.end_s} s at ${depth.db} dB: first 10 ms ${depth.first_db} dB ` +
    `(${depth.first_dry_db} dB unmuted)` +
    (depth.over_db > MUTE_TOLERANCE_DB
      ? `, ${depth.over_db} dB over its target at ${depth.over_at_s} s`
      : '');
  return {
    name: 'mutes',
    metric: 'mutes over their level',
    value: failed.length,
    threshold: 0,
    verdict: failed.length === 0 ? 'pass' : 'fail',
    evidence: (failed.length === 0 ? depths : failed).map(describe).join('; '),
  };
}
