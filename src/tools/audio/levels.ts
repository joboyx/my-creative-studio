import type { ToolCheckResult } from '../../core/tools/contract.js';
import {
  type Interval,
  type Loudness,
  parseLoudnorm,
  parseSilencedetect,
  runMedia,
  runMediaBytes,
} from '../ffmpeg.js';
import { notRun, round3 } from '../measure.js';

/*
 * The audio measurements behind the checks of the audio tools: loudness and true peak, sample
 * peak and clipped samples, silent stretches, and window levels of decoded audio for the
 * measurements that compare two signals (noise floor, ducking depth, stems against the source).
 */

/**
 * The length of one level window, in seconds: short enough to follow syllables and the gaps
 * between them, long enough to hold a few periods of a low note.
 */
export const WINDOW_S = 0.05;

/**
 * A level that stands for silence, in dB, where a window has no energy at all.
 */
export const FLOOR_DB = -120;

/**
 * What one measuring pass over a file found.
 */
export interface AudioLevels {
  /**
   * Integrated loudness and true peak, or undefined when the file has no audio.
   */
  loudness: Loudness | undefined;
  /**
   * The highest sample level in dBFS.
   */
  peak_db: number | undefined;
  /**
   * How many samples sit at full scale (0 dBFS): clipped, or about to clip in a lossy encode.
   */
  clipped: number;
  /**
   * The silent stretches (under `silenceDb` for at least `silenceMinS`).
   */
  silence: Interval[];
}

/**
 * Measures the first audio stream of a file in one decode: `silencedetect`, `volumedetect` (the
 * sample peak and how many samples hit 0 dBFS) and `loudnorm` (measure only).
 */
export async function measureAudio(
  file: string,
  duration: number,
  silence: { db: number; minS: number },
): Promise<AudioLevels> {
  const { stderr } = await runMedia('ffmpeg', [
    '-hide_banner',
    '-nostats',
    '-i',
    file,
    '-map',
    '0:a:0',
    '-af',
    `silencedetect=n=${silence.db}dB:d=${silence.minS},volumedetect,loudnorm=print_format=json`,
    '-f',
    'null',
    '-',
  ]);
  return parseLevels(stderr, duration);
}

/**
 * Reads the reports of `silencedetect`, `volumedetect` and `loudnorm` from one ffmpeg log.
 */
export function parseLevels(log: string, duration: number): AudioLevels {
  const peak = /max_volume:\s*(-?[\d.]+) dB/.exec(log);
  const peakDb = peak === null ? undefined : Number(peak[1]);
  const atZero = /histogram_0db:\s*(\d+)/.exec(log);
  return {
    loudness: parseLoudnorm(log),
    peak_db: peakDb,
    clipped: peakDb !== undefined && peakDb >= 0 && atZero !== null ? Number(atZero[1]) : 0,
    silence: parseSilencedetect(log, duration),
  };
}

/**
 * Decodes the first audio stream of a file to mono 32-bit float samples at `rate` Hz.
 */
export async function decodeMono(file: string, rate: number): Promise<Float32Array> {
  const { stdout } = await runMediaBytes('ffmpeg', [
    '-v',
    'error',
    '-i',
    file,
    '-map',
    '0:a:0',
    '-ac',
    '1',
    '-ar',
    String(rate),
    '-f',
    'f32le',
    '-',
  ]);
  // A copy, so the samples sit at an offset that a Float32Array can start at.
  const bytes = new Uint8Array(stdout);
  return new Float32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.length / 4)).slice();
}

/**
 * The RMS level in dBFS of each window of `windowS` seconds (the last, shorter window too), with
 * `FLOOR_DB` for a window of digital silence.
 */
export function windowLevels(samples: Float32Array, rate: number, windowS = WINDOW_S): number[] {
  const size = Math.max(1, Math.round(rate * windowS));
  const levels: number[] = [];
  for (let start = 0; start < samples.length; start += size) {
    const end = Math.min(samples.length, start + size);
    let sum = 0;
    for (let i = start; i < end; i++) sum += (samples[i] ?? 0) ** 2;
    const mean = sum / (end - start);
    levels.push(mean > 0 ? Math.max(FLOOR_DB, 10 * Math.log10(mean)) : FLOOR_DB);
  }
  return levels;
}

/**
 * The value under which `share` (0 to 1) of the values fall: the nearest-rank percentile.
 */
export function percentile(values: readonly number[], share: number): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil(share * sorted.length) - 1));
  return sorted[rank] ?? Number.NaN;
}

/**
 * The integrated loudness check against a target with a tolerance in LU.
 */
export function loudnessTargetCheck(
  loudness: Loudness | undefined,
  lufs: number,
  toleranceLu: number,
): ToolCheckResult {
  if (loudness === undefined) return notRun('loudness', 'no audio stream');
  const value = loudness.integrated_lufs;
  return {
    name: 'loudness',
    metric: 'LUFS',
    value,
    threshold: `${lufs} ±${toleranceLu}`,
    verdict: typeof value === 'number' && Math.abs(value - lufs) <= toleranceLu ? 'pass' : 'fail',
  };
}

/**
 * The true peak check against a ceiling in dBTP. Digital silence (`-inf`) is under any ceiling.
 */
export function truePeakCeilingCheck(
  loudness: Loudness | undefined,
  ceiling: number,
): ToolCheckResult {
  if (loudness === undefined) return notRun('true_peak', 'no audio stream');
  const value = loudness.true_peak_dbtp;
  const under = typeof value === 'number' ? value <= ceiling : value === '-inf';
  return {
    name: 'true_peak',
    metric: 'dBTP',
    value,
    threshold: ceiling,
    verdict: under ? 'pass' : 'fail',
  };
}

/**
 * The clipping check: no sample at full scale.
 */
export function clippingCheck(levels: AudioLevels): ToolCheckResult {
  if (levels.peak_db === undefined) return notRun('clipping', 'no audio stream');
  return {
    name: 'clipping',
    metric: 'samples at 0 dBFS',
    value: levels.clipped,
    threshold: 0,
    verdict: levels.clipped === 0 ? 'pass' : 'fail',
    evidence: `sample peak ${levels.peak_db} dBFS`,
  };
}

/**
 * The duration check: the made length is within `toleranceS` of the expected length.
 */
export function durationMatchCheck(
  made: number,
  expected: number,
  toleranceS: number,
  what: string,
): ToolCheckResult {
  if (!Number.isFinite(made)) {
    return { name: 'duration', verdict: 'fail', evidence: 'no length in the file' };
  }
  return {
    name: 'duration',
    metric: 's',
    value: round3(made),
    threshold: `${round3(expected)} ±${toleranceS}`,
    verdict: Math.abs(made - expected) <= toleranceS ? 'pass' : 'fail',
    evidence: `${what} is ${round3(expected)} s`,
  };
}

/**
 * The silence check of a mix: no silent stretch (dead air) of `minS` seconds or more.
 */
export function deadAirCheck(levels: AudioLevels, db: number, minS: number): ToolCheckResult {
  const listed = levels.silence.map(({ start, end }) => `${round3(start)}–${round3(end)} s`);
  const total = round3(levels.silence.reduce((sum, { start, end }) => sum + end - start, 0));
  return {
    name: 'silence',
    metric: 's',
    value: total,
    threshold: 0,
    verdict: levels.silence.length === 0 ? 'pass' : 'fail',
    evidence:
      levels.silence.length === 0
        ? `no stretch under ${db} dB for ${minS} s or more`
        : `under ${db} dB at ${listed.join(', ')}`,
  };
}
