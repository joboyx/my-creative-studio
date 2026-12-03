import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findInstalledFile } from '../../core/installed-file.js';
import { type BeatsFile, beatsFile } from '../../core/schema/beats.js';
import { valid } from '../../core/tools/assets.js';
import { type ToolCheckResult, type ToolRun, ToolFailure } from '../../core/tools/contract.js';
import { probeMedia } from '../ffmpeg.js';
import { runHelper, uvArgs, uvMissing } from '../helper.js';
import { round3 } from '../measure.js';
import { audioInput } from './clean.js';

/**
 * The pinned Python packages of the beat tracking helper. uv caches them, so only the first run
 * downloads them.
 */
export const BEATS_PYTHON = {
  python: '3.12',
  packages: ['librosa==0.11.0', 'numpy==2.5.5', 'soundfile==0.13.1'],
} as const;

/**
 * The fewest beats a track needs for the `beats` check: two bars of four.
 */
export const MIN_BEATS = 8;

/**
 * The tempo range the `beats` check takes as music, in BPM; outside it the tracker locked onto
 * noise, or onto half or double time.
 */
export const TEMPO_RANGE_BPM = [40, 240] as const;

/**
 * The largest spread of the gaps between beats (their coefficient of variation) for the `steady`
 * check: a steady pulse that cuts can follow.
 */
export const MAX_BEAT_SPREAD = 0.1;

/**
 * One beat tracking for a runner: the media file, the beats JSON to write, and the beats per bar.
 */
export interface BeatsRequest {
  /**
   * The audio or video file.
   */
  media: string;
  /**
   * The beats JSON file to write (`beatsFile`).
   */
  out: string;
  /**
   * The beats in one bar, for the downbeats.
   */
  beatsPerBar: number;
}

/**
 * Runs one beat tracking. The shipped runner starts `python/beats.py` through uv; the test bundle
 * passes a fake one.
 */
export type BeatsRunner = (request: BeatsRequest) => Promise<void>;

/**
 * The shipped runner: librosa through uv.
 */
export const uvBeats: BeatsRunner = async ({ media, out, beatsPerBar }) => {
  const script = findInstalledFile(import.meta.url, join('python', 'beats.py'));
  const args = [media, '--out', out, '--beats-per-bar', String(beatsPerBar)];
  await runHelper('uv', uvArgs(BEATS_PYTHON, script, args), {
    missing: () => uvMissing('audio.beats runs librosa through uv'),
    failed: (code, last) =>
      new ToolFailure(
        `audio.beats failed (exit ${String(code)}): ${last}`,
        'check that the source has an audio track; the lines above on stderr show the full error',
      ),
  });
};

/**
 * The `beats` check: enough beats at a tempo in `TEMPO_RANGE_BPM`.
 */
export function beatsCheck(beats: BeatsFile): ToolCheckResult {
  const [low, high] = TEMPO_RANGE_BPM;
  const tempo = round3(beats.tempo_bpm);
  const pass = beats.beats.length >= MIN_BEATS && tempo >= low && tempo <= high;
  return {
    name: 'beats',
    metric: 'beats',
    value: beats.beats.length,
    threshold: `≥ ${MIN_BEATS} at ${low}-${high} BPM`,
    verdict: pass ? 'pass' : 'fail',
    evidence: `${beats.beats.length} beats at ${tempo} BPM, ${beats.downbeats.length} downbeats`,
  };
}

/**
 * The spread of the gaps between beats: their standard deviation over their mean, or undefined
 * with fewer than three beats.
 */
export function beatSpread(beats: readonly number[]): number | undefined {
  if (beats.length < 3) return undefined;
  const gaps = beats.slice(1).map((time, index) => time - (beats[index] ?? 0));
  const mean = gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length;
  const variance = gaps.reduce((sum, gap) => sum + (gap - mean) ** 2, 0) / gaps.length;
  return mean > 0 ? round3(Math.sqrt(variance) / mean) : undefined;
}

/**
 * The `steady` check: the gaps between beats spread by at most `MAX_BEAT_SPREAD` of their mean.
 * Not run with fewer than three beats.
 */
export function steadyCheck(beats: BeatsFile): ToolCheckResult {
  const spread = beatSpread(beats.beats);
  if (spread === undefined) {
    return { name: 'steady', verdict: 'not_run', evidence: 'fewer than three beats' };
  }
  return {
    name: 'steady',
    value: spread,
    threshold: `≤ ${MAX_BEAT_SPREAD}`,
    verdict: spread <= MAX_BEAT_SPREAD ? 'pass' : 'fail',
    evidence: `the gaps between beats vary by ${round3(spread * 100)}% of their mean`,
  };
}

/**
 * Makes the `audio.beats` tool around a runner: it tracks the beats of an audio or video asset
 * and writes a beats JSON asset (tempo, beat and downbeat times, strength at each beat), child of
 * the source, for cuts on the beat. Checks that the beats are enough at a music tempo (`beats`)
 * and steady (`steady`).
 */
export function makeBeats(runner: BeatsRunner): ToolRun {
  return async (input) => {
    const source = audioInput(input, 'source', 'audio.beats');
    const beatsPerBar = Number(input.values['beats_per_bar']);
    if (!Number.isInteger(beatsPerBar) || beatsPerBar < 2 || beatsPerBar > 12) {
      throw new ToolFailure(
        `--beats-per-bar ${beatsPerBar} is out of range`,
        'use a whole number from 2 to 12 (4 for most pop, 3 for a waltz)',
      );
    }
    const info = await probeMedia(source.file);
    if (info.audio === undefined) {
      throw new ToolFailure(`${source.record.id} has no audio stream`, 'pass an asset with sound');
    }
    const file = join(input.outDir, 'beats.json');
    await runner({ media: source.file, out: file, beatsPerBar });
    const beats = valid(beatsFile, 'beats file', JSON.parse(readFileSync(file, 'utf8')));
    return {
      file,
      checks: [beatsCheck(beats), steadyCheck(beats)],
      parents: [source.record.id],
      // librosa runs on numpy only: there is no GPU path, and a song takes about a second.
      settings: { tempo_bpm: round3(beats.tempo_bpm), beats: beats.beats.length, device: 'cpu' },
    };
  };
}

/**
 * `audio.beats` with the shipped librosa runner.
 */
export const audioBeats: ToolRun = makeBeats(uvBeats);
