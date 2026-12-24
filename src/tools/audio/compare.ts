import type { ToolCheckResult } from '../../core/tools/contract.js';
import { round3 } from '../measure.js';
import { FLOOR_DB, WINDOW_S, percentile } from './levels.js';

/*
 * Measurements that compare window levels (dBFS per `WINDOW_S`) of two signals: the noise floor
 * of a file before and after a clean, the speech it kept, and how deep a music bed dips under a
 * voice. Pure functions, so the tests give them literal levels.
 */

/**
 * The speech level of a file (the 90th percentile of its windows), its noise floor (the 10th
 * percentile) and their distance in dB.
 */
export interface SpeechNoise {
  /**
   * The level of the loud windows, in dBFS.
   */
  speech_db: number;
  /**
   * The level of the quiet windows (pauses, room tone, hiss), in dBFS.
   */
  floor_db: number;
  /**
   * `speech_db - floor_db`: how far the speech stands above the noise.
   */
  snr_db: number;
}

/**
 * The speech level, noise floor and their distance of one file's window levels.
 */
export function speechNoise(levels: readonly number[]): SpeechNoise {
  const speech = percentile(levels, 0.9);
  const floor = percentile(levels, 0.1);
  return { speech_db: round3(speech), floor_db: round3(floor), snr_db: round3(speech - floor) };
}

/**
 * How much the clean may lower the distance between speech and noise before its `noise` check
 * fails, in dB. A clean that does not denoise (`--denoise 0`) does not run the check: its
 * loudness pass raises the quiet windows with the loud ones.
 */
export const NOISE_SLACK_DB = 0.5;

/**
 * The `noise` check of a clean: the speech stands at least as far above the noise floor after
 * the clean as before (within `NOISE_SLACK_DB`). The value is the change of that distance in dB.
 */
export function noiseCheck(before: SpeechNoise, after: SpeechNoise): ToolCheckResult {
  const gain = round3(after.snr_db - before.snr_db);
  return {
    name: 'noise',
    metric: 'dB',
    value: gain,
    threshold: `≥ -${NOISE_SLACK_DB}`,
    verdict: gain >= -NOISE_SLACK_DB ? 'pass' : 'fail',
    evidence: `noise floor ${before.snr_db} dB under the speech before, ${after.snr_db} dB after`,
  };
}

/**
 * How far under its own speech level a window may sit and still count as speech, in dB.
 */
export const SPEECH_RANGE_DB = 30;

/**
 * The share of speech windows the clean must keep for its `speech_kept` check to pass: a denoise
 * that is too strong gates the quiet words away.
 */
export const MIN_SPEECH_KEPT = 0.9;

/**
 * The `speech_kept` check of a clean: of the windows that held speech before (within
 * `SPEECH_RANGE_DB` of the speech level), the share that still do after, measured against the
 * speech level after. The value is that share.
 */
export function speechKeptCheck(
  before: readonly number[],
  after: readonly number[],
): ToolCheckResult {
  const gateBefore = percentile(before, 0.9) - SPEECH_RANGE_DB;
  const gateAfter = percentile(after, 0.9) - SPEECH_RANGE_DB;
  let speech = 0;
  let kept = 0;
  const length = Math.min(before.length, after.length);
  for (let i = 0; i < length; i++) {
    if ((before[i] ?? FLOOR_DB) < gateBefore) continue;
    speech += 1;
    if ((after[i] ?? FLOOR_DB) >= gateAfter) kept += 1;
  }
  const share = speech === 0 ? 1 : round3(kept / speech);
  return {
    name: 'speech_kept',
    metric: 'share',
    value: share,
    threshold: MIN_SPEECH_KEPT,
    verdict: share >= MIN_SPEECH_KEPT ? 'pass' : 'fail',
    evidence: `${kept} of ${speech} speech windows of ${WINDOW_S * 1000} ms kept`,
  };
}

/**
 * The level in dBFS above which a window of the voice bus counts as speech.
 */
export const VOICE_GATE_DB = -45;

/**
 * The level in dBFS under which a window of the music bus counts as no music (before its first
 * note, after its fade out), so it does not count for the ducking depth.
 */
export const MUSIC_GATE_DB = -70;

/**
 * How far the measured dip under speech may be from the asked depth, and the most the music may
 * stay dipped away from speech, before the `ducking` check fails, in dB.
 */
export const DUCKING_TOLERANCE_DB = 2;

/**
 * How deep the music dips: in each window, the level of the music bus before the ducking minus
 * its level after, at the same moment, so the music's own loud and quiet passages do not count.
 * Under speech it should be the asked depth; away from speech (the windows more than `settleS`
 * from any speech, past the attack and release ramps) about 0.
 */
export interface DuckingDepth {
  /**
   * The median dip under speech in dB, or null when no music plays under speech.
   */
  depth_db: number | null;
  /**
   * The median dip away from speech in dB, or null when there is no such window with music.
   */
  gap_dip_db: number | null;
  /**
   * The windows counted under speech.
   */
  speech_windows: number;
  /**
   * The windows counted away from speech.
   */
  gap_windows: number;
}

/**
 * Measures the ducking from the window levels of the voice bus and of the music bus before
 * (`dry`) and after (`ducked`) the ducking. Windows where the dry music is under `MUSIC_GATE_DB`
 * (before its first note, after its fade out) do not count.
 */
export function duckingDepth(
  voice: readonly number[],
  dry: readonly number[],
  ducked: readonly number[],
  settleS: number,
): DuckingDepth {
  const settle = Math.ceil(settleS / WINDOW_S);
  const length = Math.min(voice.length, dry.length, ducked.length);
  const speech = Array.from({ length }, (_, i) => (voice[i] ?? FLOOR_DB) >= VOICE_GATE_DB);
  const near = (i: number) => {
    for (let j = Math.max(0, i - settle); j <= Math.min(length - 1, i + settle); j++) {
      if (speech[j]) return true;
    }
    return false;
  };
  const under: number[] = [];
  const gaps: number[] = [];
  for (let i = 0; i < length; i++) {
    const before = dry[i] ?? FLOOR_DB;
    if (before < MUSIC_GATE_DB) continue;
    const dip = before - (ducked[i] ?? FLOOR_DB);
    if (speech[i]) under.push(dip);
    else if (!near(i)) gaps.push(dip);
  }
  return {
    depth_db: under.length === 0 ? null : round3(percentile(under, 0.5)),
    gap_dip_db: gaps.length === 0 ? null : round3(percentile(gaps, 0.5)),
    speech_windows: under.length,
    gap_windows: gaps.length,
  };
}

/**
 * The evidence of a `ducking` check that passes because the mix asks for no dip.
 */
export const NOTHING_TO_DUCK = 'no music plays under speech, or ducking is off: nothing to duck';

/**
 * The `ducking` check of a mix: under speech the music dips by the asked depth (within
 * `DUCKING_TOLERANCE_DB`), and away from speech it comes back (a dip of at most
 * `DUCKING_TOLERANCE_DB`, when the mix has such a stretch). It passes when no music plays under
 * speech, and is not run when no speech was found in the voice tracks (`depth` undefined), so
 * nothing ducked the music.
 */
export function duckingCheck(depth: DuckingDepth | undefined, askedDb: number): ToolCheckResult {
  if (depth === undefined) {
    return {
      name: 'ducking',
      verdict: 'not_run',
      evidence: 'no speech was found in the voice tracks, so the music did not duck',
    };
  }
  if (depth.depth_db === null) {
    return { name: 'ducking', verdict: 'pass', evidence: NOTHING_TO_DUCK };
  }
  const deep = Math.abs(depth.depth_db - askedDb) <= DUCKING_TOLERANCE_DB;
  const back = depth.gap_dip_db === null || depth.gap_dip_db <= DUCKING_TOLERANCE_DB;
  const gaps =
    depth.gap_dip_db === null
      ? 'no stretch away from speech to check the music comes back'
      : `${depth.gap_dip_db} dB away from speech (median of ${depth.gap_windows} windows)`;
  return {
    name: 'ducking',
    metric: 'dB',
    value: depth.depth_db,
    threshold: `${askedDb} ±${DUCKING_TOLERANCE_DB}`,
    verdict: deep && back ? 'pass' : 'fail',
    evidence: `the music dips ${depth.depth_db} dB under speech (median of ${depth.speech_windows} windows) and ${gaps}`,
  };
}

/**
 * The level of the difference between a source and the sum of its stems, relative to the source,
 * in dB: how much of the source the stems leave out or add. Samples past the shorter signal do
 * not count. Infinity when the source is silent.
 */
export function residualDb(source: Float32Array, stems: readonly Float32Array[]): number {
  const length = Math.min(source.length, ...stems.map((stem) => stem.length));
  let sourceEnergy = 0;
  let residual = 0;
  for (let i = 0; i < length; i++) {
    const original = source[i] ?? 0;
    let sum = 0;
    for (const stem of stems) sum += stem[i] ?? 0;
    sourceEnergy += original ** 2;
    residual += (original - sum) ** 2;
  }
  if (sourceEnergy === 0) return Number.POSITIVE_INFINITY;
  if (residual === 0) return FLOOR_DB;
  return round3(10 * Math.log10(residual / sourceEnergy));
}

/**
 * The most the sum of the stems may differ from the source for the `stems_sum` check to pass, in
 * dB under the source.
 */
export const MAX_RESIDUAL_DB = -20;

/**
 * The `stems_sum` check of a separation: the stems add up to the source, within
 * `MAX_RESIDUAL_DB`.
 */
export function stemsSumCheck(residual: number, stems: readonly string[]): ToolCheckResult {
  return {
    name: 'stems_sum',
    metric: 'dB',
    value: Number.isFinite(residual) ? residual : String(residual),
    threshold: `≤ ${MAX_RESIDUAL_DB}`,
    verdict: residual <= MAX_RESIDUAL_DB ? 'pass' : 'fail',
    evidence: `${stems.join(' + ')} against the source: the difference is ${Number.isFinite(residual) ? `${residual} dB under the source` : 'undefined (silent source)'}`,
  };
}
