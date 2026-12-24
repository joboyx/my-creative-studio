import { readAssets } from '../../core/log.js';
import { assetFile } from '../../core/tools/assets.js';
import type { ToolCheckResult } from '../../core/tools/contract.js';
import { decodeMono, percentile } from '../audio/levels.js';
import { type Loudness, type MediaInfo, probeMedia } from '../ffmpeg.js';
import { notRun, round3 } from '../measure.js';
import { assetShaped, propStrings } from './code.js';

/*
 * The `sound-source` check of `motion.render`: does the render play the sound of the files its
 * props name? A composition can play other sound than its props file says, for example when
 * Remotion merges the props file over the composition's `defaultProps` and the props file leaves
 * out the key that names the sound: the defaults' file plays instead of the props file's. Or the
 * code plays a sound file that no props entry names.
 */

/**
 * The sample rate both signals are compared at, in Hz: speech and music keep most of their
 * energy under its 2 kHz Nyquist limit, and a long source stays small in memory.
 */
export const MATCH_RATE = 4000;

/**
 * The length of one stretch of the render that is matched on its own, in seconds. A cut moves
 * the source time, so each stretch finds its own place in the source.
 */
export const STRETCH_S = 3;

/**
 * The envelope step of the coarse search, in samples at `MATCH_RATE` (10 ms).
 */
const HOP = 40;

/**
 * How many places in the source the coarse search keeps per stretch for the sample-exact match.
 */
const CANDIDATES = 3;

/**
 * A stretch of the render more than this many dB under its loudest stretch does not count: a
 * pause or a fade matches any quiet part of any file.
 */
const QUIET_DB = 30;

/**
 * The median correlation the stretches of the render need with one sound file of the props for
 * the check to pass. Measured on real 9:16 clip renders of streamed speech: the render's own
 * sound, through Remotion's mix (a gain, cuts, fades and ducks), the AAC encode and the downmix to
 * mono, measures 0.94 to 1.0 per stretch; the sound of another clip, at its best place anywhere
 * in that clip's source, 0.02 to 0.11 (median 0.03 to 0.04). 0.5 sits far from both, and still
 * passes a sound that the composition mixes with a second, unrelated bed at the same level
 * (1/√2, about 0.71, in theory).
 */
export const SOUND_MATCH_MIN = 0.5;

/*
 * The RMS of each `HOP` samples.
 */
function envelope(samples: Float32Array): Float64Array {
  const out = new Float64Array(Math.floor(samples.length / HOP));
  for (let frame = 0; frame < out.length; frame++) {
    let sum = 0;
    for (let i = frame * HOP; i < (frame + 1) * HOP; i++) sum += (samples[i] ?? 0) ** 2;
    out[frame] = Math.sqrt(sum / HOP);
  }
  return out;
}

/*
 * The envelope lags (into the source envelope padded with `pad` zero frames on each side, so a
 * stretch may hang over either end of a short source) of the `CANDIDATES` best normalised
 * correlations of `part` against `source`, at least half a stretch apart.
 */
function coarseLags(part: Float64Array, source: Float64Array): number[] {
  const n = part.length;
  const pad = n;
  const padded = new Float64Array(source.length + 2 * pad);
  padded.set(source, pad);
  let mean = 0;
  for (const value of part) mean += value;
  mean /= n;
  const centred = part.map((value) => value - mean);
  let partNorm = 0;
  for (const value of centred) partNorm += value * value;
  const lags = padded.length - n + 1;
  const scores = new Float64Array(lags);
  let sum = 0;
  let squares = 0;
  for (let i = 0; i < n; i++) {
    sum += padded[i]!;
    squares += padded[i]! ** 2;
  }
  for (let lag = 0; lag < lags; lag++) {
    if (lag > 0) {
      const out = padded[lag - 1]!;
      const added = padded[lag + n - 1]!;
      sum += added - out;
      squares += added * added - out * out;
    }
    const spread = squares - (sum * sum) / n;
    if (spread <= 1e-12 || partNorm <= 1e-12) continue;
    let dot = 0;
    for (let i = 0; i < n; i++) dot += centred[i]! * padded[lag + i]!;
    scores[lag] = dot / Math.sqrt(partNorm * spread);
  }
  const picked: number[] = [];
  const order = Array.from(scores.keys()).sort((a, b) => scores[b]! - scores[a]!);
  for (const lag of order) {
    if (picked.length === CANDIDATES) break;
    if (picked.every((other) => Math.abs(other - lag) >= n / 2)) picked.push(lag);
  }
  return picked.map((lag) => (lag - pad) * HOP);
}

/*
 * The best normalised correlation of the samples `part` with `source` at a sample offset within
 * one `HOP` of `offset` (samples outside the source count as silence).
 */
function exactMatch(part: Float32Array, source: Float32Array, offset: number): number {
  let partNorm = 0;
  for (const value of part) partNorm += value * value;
  let best = 0;
  for (let at = offset - HOP; at <= offset + HOP; at++) {
    let dot = 0;
    let norm = 0;
    const from = Math.max(0, -at);
    const to = Math.min(part.length, source.length - at);
    for (let i = from; i < to; i++) {
      const value = source[at + i]!;
      dot += part[i]! * value;
      norm += value * value;
    }
    if (norm > 0 && partNorm > 0) best = Math.max(best, dot / Math.sqrt(partNorm * norm));
  }
  return best;
}

/**
 * How well each stretch of `render` matches `source`, both mono at `MATCH_RATE`: for each
 * `STRETCH_S` stretch (the whole render when it is shorter) that is not `QUIET_DB` under the
 * loudest one, the best normalised cross-correlation at any place in the source (an envelope
 * search finds the places, the samples settle the score). Empty when the render is silent.
 */
export function stretchMatches(render: Float32Array, source: Float32Array): number[] {
  const size = Math.min(render.length, STRETCH_S * MATCH_RATE);
  if (size < HOP) return [];
  const stretches: Float32Array[] = [];
  for (let start = 0; start + size <= render.length; start += size) {
    stretches.push(render.subarray(start, start + size));
  }
  const levels = stretches.map((part) => {
    let sum = 0;
    for (const value of part) sum += value * value;
    return sum / part.length;
  });
  const loudest = Math.max(...levels);
  if (loudest <= 0) return [];
  const sourceEnvelope = envelope(source);
  const scores: number[] = [];
  stretches.forEach((part, index) => {
    if (10 * Math.log10(levels[index]! / loudest) < -QUIET_DB) return;
    const offsets = coarseLags(envelope(part), sourceEnvelope);
    scores.push(Math.max(0, ...offsets.map((offset) => exactMatch(part, source, offset))));
  });
  return scores;
}

/*
 * The files of `parents` (asset ids) that have an audio stream, with their asset ids.
 */
async function soundFiles(
  projectDir: string,
  parents: readonly string[],
): Promise<{ asset: string; file: string }[]> {
  const records = new Map(readAssets(projectDir).map((record) => [record.id, record]));
  const sounds: { asset: string; file: string }[] = [];
  for (const asset of parents) {
    const record = records.get(asset);
    if (record === undefined || (record.type !== 'audio' && record.type !== 'video')) continue;
    const file = assetFile(projectDir, record);
    if ((await probeMedia(file)).audio !== undefined) sounds.push({ asset, file });
  }
  return sounds;
}

/*
 * The top-level keys that the props the composition rendered with (`played`: Remotion merges
 * the props file over the composition's `defaultProps`) take from the defaults and that name
 * an asset: media that plays but that the props file does not name.
 */
function mediaFromDefaults(
  played: Record<string, unknown>,
  given: Record<string, unknown>,
): string[] {
  return Object.keys(played).filter(
    (key) => !(key in given) && propStrings(played[key]).some(assetShaped),
  );
}

/**
 * What the `sound-source` check of a render reads.
 */
export interface SoundSourceInput {
  /**
   * The project folder.
   */
  projectDir: string;
  /**
   * The rendered file.
   */
  file: string;
  /**
   * The probe of the rendered file.
   */
  made: MediaInfo;
  /**
   * The loudness of the rendered file, undefined when it has no audio stream.
   */
  loudness: Loudness | undefined;
  /**
   * The assets the props file names (`propsAssets`), by asset id.
   */
  named: readonly string[];
  /**
   * The assets of the props the composition rendered with (`playedAssets`), by asset id.
   */
  parents: readonly string[];
  /**
   * The props file, or undefined when the render had none.
   */
  given: Record<string, unknown> | undefined;
  /**
   * The props the composition rendered with, as Remotion's `selectComposition` returns them
   * (the props file over the composition's default props).
   */
  played: Record<string, unknown>;
}

/**
 * The `sound-source` check of a render: the render plays the sound of the files its props name.
 * When the props the composition rendered with name no file with sound, it passes on a silent
 * render and fails on one with sound, since that sound comes from a file no props entry names.
 * Else the value is the median of `stretchMatches` against the best of the sound files the props
 * file names (all the sound files of the merged props when the props file names none), and it
 * passes at `SOUND_MATCH_MIN` or more; a failure names the props the composition took from its
 * default props that name media. Not run when the render has no audio stream or is silent while
 * the props name a sound file.
 */
export async function soundSourceCheck(input: SoundSourceInput): Promise<ToolCheckResult> {
  const all = await soundFiles(input.projectDir, input.parents);
  if (all.length === 0) {
    const lufs = input.loudness?.integrated_lufs;
    return lufs === undefined || lufs === '-inf'
      ? {
          name: 'sound-source',
          verdict: 'pass',
          evidence: 'no sound file in the props; the render is silent',
        }
      : {
          name: 'sound-source',
          verdict: 'fail',
          evidence: `a sound plays (${lufs} LUFS) that no props entry names: the props name no file with sound. Bring the sound in with mycs asset add and name it in the props by its asset path`,
        };
  }
  // The props file's own sound files when it names any: a sound that the default props add
  // must not hide a render that lost the sound the props file asks for.
  const own = all.filter((sound) => input.named.includes(sound.asset));
  const sounds = own.length > 0 ? own : all;
  if (input.made.audio === undefined) {
    return notRun('sound-source', 'the render has no audio stream to match');
  }
  const made = await decodeMono(input.file, MATCH_RATE);
  let best: { asset: string; median: number; matched: number; total: number } | undefined;
  for (const sound of sounds) {
    const scores = stretchMatches(made, await decodeMono(sound.file, MATCH_RATE));
    if (scores.length === 0) {
      return notRun('sound-source', 'the render is silent, so there is no sound to match');
    }
    const median = round3(percentile(scores, 0.5));
    if (best === undefined || median > best.median) {
      best = {
        asset: sound.asset,
        median,
        matched: scores.filter((score) => score >= SOUND_MATCH_MIN).length,
        total: scores.length,
      };
    }
  }
  const { asset, median, matched, total } = best!;
  const of = sounds.length > 1 ? `, the best of the ${sounds.length} sound files of the props` : '';
  const pass = median >= SOUND_MATCH_MIN;
  const defaults =
    pass || input.given === undefined ? [] : mediaFromDefaults(input.played, input.given);
  const cause =
    defaults.length === 0
      ? ''
      : `. The composition took ${defaults.join(', ')} from its default props, since the props file leaves ${defaults.length === 1 ? 'it' : 'them'} out (Remotion merges the props file over the default props): set ${defaults.length === 1 ? 'it' : 'each'} in the props file`;
  return {
    name: 'sound-source',
    metric: 'correlation',
    value: median,
    threshold: SOUND_MATCH_MIN,
    verdict: pass ? 'pass' : 'fail',
    evidence: `${matched} of ${total} loud ${STRETCH_S} s stretches of the render match the sound of ${asset}${of}; median correlation ${median}${cause}`,
  };
}
