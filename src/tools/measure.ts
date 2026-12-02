import type { ToolCheckResult } from '../core/tools/contract.js';
import type { Interval, Loudness, MediaInfo } from './ffmpeg.js';
import type { Thresholds } from './profile.js';

/**
 * Rounds a measured value to 3 decimals, so the log holds no float noise.
 */
export function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * A check that could not run on this file, with the reason as its evidence.
 */
export function notRun(name: string, reason: string): ToolCheckResult {
  return { name, verdict: 'not_run', evidence: reason };
}

/**
 * Checks the frame size against the profile (`width`x`height`).
 */
export function sizeCheck(info: MediaInfo, limits: Thresholds): ToolCheckResult {
  if (info.video === undefined) return notRun('size', 'no video stream');
  const value = `${info.video.width}x${info.video.height}`;
  const threshold = `${limits.width}x${limits.height}`;
  return {
    name: 'size',
    metric: 'pixels',
    value,
    threshold,
    verdict: value === threshold ? 'pass' : 'fail',
  };
}

/**
 * Checks that a detection filter found no stretch: the value is the total length in seconds,
 * and the evidence lists each stretch.
 */
export function stretchCheck(
  name: string,
  what: string,
  stretches: Interval[] | undefined,
  missing: string,
): ToolCheckResult {
  if (stretches === undefined) return notRun(name, missing);
  const total = round3(stretches.reduce((sum, { start, end }) => sum + end - start, 0));
  const listed = stretches.map(({ start, end }) => `${round3(start)}–${round3(end)} s`);
  return {
    name,
    metric: 's',
    value: total,
    threshold: 0,
    verdict: stretches.length === 0 ? 'pass' : 'fail',
    evidence: stretches.length === 0 ? `no ${what}` : `${what} at ${listed.join(', ')}`,
  };
}

/**
 * Checks the integrated loudness against the profile target and tolerance.
 */
export function loudnessCheck(loudness: Loudness | undefined, limits: Thresholds): ToolCheckResult {
  if (loudness === undefined) return notRun('loudness', 'no audio stream');
  const value = loudness.integrated_lufs;
  const inRange =
    typeof value === 'number' &&
    Math.abs(value - limits.loudness_lufs) <= limits.loudness_tolerance_lu;
  return {
    name: 'loudness',
    metric: 'LUFS',
    value,
    threshold: `${limits.loudness_lufs} ±${limits.loudness_tolerance_lu}`,
    verdict: inRange ? 'pass' : 'fail',
  };
}

/**
 * Checks the true peak against the profile ceiling.
 */
export function truePeakCheck(loudness: Loudness | undefined, limits: Thresholds): ToolCheckResult {
  if (loudness === undefined) return notRun('true_peak', 'no audio stream');
  const value = loudness.true_peak_dbtp;
  // Digital silence has a peak of -inf, under any ceiling.
  const under = typeof value === 'number' ? value <= limits.true_peak_max_dbtp : value === '-inf';
  return {
    name: 'true_peak',
    metric: 'dBTP',
    value,
    threshold: limits.true_peak_max_dbtp,
    verdict: under ? 'pass' : 'fail',
  };
}
