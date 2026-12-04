import { ToolFailure } from '../core/tools/contract.js';
import { loudnormReport, runMedia } from './ffmpeg.js';

/**
 * The loudness range target of the loudness pass, in LU (the loudnorm default).
 */
export const LOUDNESS_RANGE_LU = 11;

/**
 * The sample rate the true-peak limiter works at: 4 times 48 kHz, so it also catches most of the
 * peaks between samples that a true-peak meter finds.
 */
const LIMITER_RATE = 192_000;

/**
 * How close to the target, in LU, the limited loudness pass stops correcting its gain, and the
 * most measuring passes it takes.
 */
const LIMITER_TOLERANCE_LU = 0.2;
const LIMITER_PASSES = 4;

/**
 * Where the loudness pass aims: the integrated loudness, the true-peak ceiling it keeps under and
 * the sample rate of its output.
 */
export interface LoudnessTarget {
  /**
   * The integrated loudness to reach, in LUFS.
   */
  lufs: number;
  /**
   * The true peak to stay under, in dBTP.
   */
  ceilingDbtp: number;
  /**
   * The sample rate of the output, in Hz.
   */
  rate: number;
}

/**
 * Measures the first audio stream of `file`, after the filters of `chain` when given, with
 * `loudnorm=print_format=json` and returns its report.
 */
export async function measureLoudness(
  file: string,
  target: string,
  chain?: string,
): Promise<Record<string, string> | undefined> {
  const { stderr } = await runMedia('ffmpeg', [
    '-hide_banner',
    '-nostats',
    '-i',
    file,
    '-map',
    '0:a:0',
    '-af',
    `${chain === undefined ? '' : `${chain},`}loudnorm=${target}:print_format=json`,
    '-f',
    'null',
    '-',
  ]);
  return loudnormReport(stderr);
}

/**
 * A gain in dB, then a true-peak limiter at `ceiling` dBTP (an `alimiter` on 4 times oversampled
 * audio, with its auto level off), then the output sample rate.
 */
function limitedChain(gain: number, ceiling: number, rate: number): string {
  const limit = (10 ** (ceiling / 20)).toFixed(6);
  return (
    `volume=${gain.toFixed(2)}dB,aresample=${LIMITER_RATE},` +
    `alimiter=limit=${limit}:attack=1:release=50:level=false,aresample=${rate}`
  );
}

/**
 * The audio filters that bring `file` to the target loudness, from a first pass that measures it
 * (two-pass loudness). When the linear gain to the target keeps the true peak under the ceiling,
 * it is loudnorm's linear mode. Otherwise (short, spiky speech) a linear gain stops at the
 * ceiling, short of the target, and loudnorm's fallback undershoots too, so the gain goes on and
 * a true-peak limiter holds the peaks; limiting takes off some loudness, so the gain is measured
 * again and corrected, up to `LIMITER_PASSES` times, until it is within `LIMITER_TOLERANCE_LU` of
 * the target. Throws a ToolFailure when the audio is silent.
 */
export async function loudnessFilter(file: string, aim: LoudnessTarget): Promise<string> {
  const target = `I=${aim.lufs}:TP=${aim.ceilingDbtp}:LRA=${LOUDNESS_RANGE_LU}`;
  const measured = await measureLoudness(file, target);
  const input = Number(measured?.['input_i']);
  if (measured === undefined || !Number.isFinite(input)) {
    throw new ToolFailure(
      'the audio is silent, so its loudness cannot be set',
      'use a file with sound, or remove the audio track first',
    );
  }
  let gain = aim.lufs - input;
  if (Number(measured['input_tp']) + gain <= aim.ceilingDbtp) {
    // loudnorm in ffmpeg 8 can stamp a short output frame as a full 100 ms one, which leaves a
    // gap in the timestamps: the audio track then ends up to 100 ms after its last sample (a 3 s
    // track muxes as 3.1 s) and drifts behind the video. `asetpts` stamps each frame again from
    // the samples before it, from the first frame's time.
    return (
      `loudnorm=${target}:measured_I=${measured['input_i']}:measured_TP=${measured['input_tp']}` +
      `:measured_LRA=${measured['input_lra']}:measured_thresh=${measured['input_thresh']}` +
      `:offset=${measured['target_offset']}:linear=true,aresample=${aim.rate},` +
      'asetpts=STARTPTS+N/SR/TB'
    );
  }
  for (let pass = 0; pass < LIMITER_PASSES; pass++) {
    const limited = await measureLoudness(
      file,
      target,
      limitedChain(gain, aim.ceilingDbtp, aim.rate),
    );
    const miss = aim.lufs - Number(limited?.['input_i']);
    if (!Number.isFinite(miss) || Math.abs(miss) <= LIMITER_TOLERANCE_LU) break;
    gain += miss;
  }
  return limitedChain(gain, aim.ceilingDbtp, aim.rate);
}
