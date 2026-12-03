// Adapted from OpenMontage tools/analysis/scene_detect.py (AGPL-3.0); modified: ffmpeg's scene
// score only (no PySceneDetect), a minimum shot length, and the my-creative-studio shot list
// written as the tool output.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { ToolFailure, type ToolRun } from '../core/tools/contract.js';
import { analysisDecode } from './encode.js';
import { probeMedia, runMedia } from './ffmpeg.js';
import { numberValue } from './inputs.js';
import { round3 } from './measure.js';

/**
 * One shot of a video: its start and end in seconds, and the scene score of the cut into it
 * (0 for the first shot).
 */
export const shot = z.object({
  index: z.number().int().nonnegative(),
  start: z.number().nonnegative(),
  end: z.number().positive(),
  score: z.number().min(0).max(1),
});

/**
 * The shot list that `scene.detect` writes: the source asset, its duration, the threshold used
 * and the shots in order.
 */
export const shotList = z.object({
  source: z.string().min(1),
  duration_s: z.number().positive(),
  threshold: z.number(),
  shots: z.array(shot).min(1),
});

/**
 * A shot list.
 */
export type ShotList = z.infer<typeof shotList>;

/**
 * Reads the cut times and scores that `select='gt(scene,T)',metadata=print` logged.
 */
export function parseSceneCuts(log: string): { at: number; score: number }[] {
  const cuts: { at: number; score: number }[] = [];
  let at: number | undefined;
  for (const line of log.split('\n')) {
    const time = /pts_time:(\S+)/.exec(line);
    if (time !== null) at = Number(time[1]);
    const score = /lavfi\.scene_score=(\S+)/.exec(line);
    if (score !== null && at !== undefined) {
      cuts.push({ at, score: Number(score[1]) });
      at = undefined;
    }
  }
  return cuts;
}

/**
 * Finds the hard cuts of a video: the frames whose ffmpeg scene score (the change from the frame
 * before, 0 to 1, on a 320-pixel-wide copy) is above `threshold`, at least `minShot` seconds
 * after the cut before, so a flash or fast motion does not split a shot into slivers.
 */
export async function detectCuts(
  file: string,
  threshold: number,
  minShot: number,
  decode: readonly string[] = [],
): Promise<{ at: number; score: number }[]> {
  const { stdout } = await runMedia('ffmpeg', [
    '-hide_banner',
    '-nostats',
    '-v',
    'error',
    ...decode,
    '-i',
    file,
    '-map',
    '0:v:0',
    '-vf',
    `scale=320:-2,select='gt(scene,${threshold})',metadata=print:file=-`,
    '-f',
    'null',
    '-',
  ]);
  const kept: { at: number; score: number }[] = [];
  for (const cut of parseSceneCuts(stdout)) {
    const last = kept.at(-1)?.at ?? 0;
    if (cut.at - last >= minShot) kept.push(cut);
  }
  return kept;
}

/**
 * Turns cut times into shots that cover the whole video, from 0 to `duration`.
 */
export function shotsFromCuts(
  cuts: readonly { at: number; score: number }[],
  duration: number,
): ShotList['shots'] {
  const starts = [{ at: 0, score: 0 }, ...cuts.filter((cut) => cut.at > 0 && cut.at < duration)];
  return starts.map((cut, index) => ({
    index,
    start: round3(cut.at),
    end: round3(starts[index + 1]?.at ?? duration),
    score: round3(cut.score),
  }));
}

/**
 * `scene.detect`: finds the cuts of a video with ffmpeg's scene score and writes its shot list
 * (JSON: `{source, duration_s, threshold, shots[{index, start, end, score}]}`). `frames.contact
 * --shots <asset_id>` makes a contact sheet with one frame per shot.
 */
export const sceneDetect: ToolRun = async (input) => {
  const source = input.assets['source'];
  if (source === undefined) throw new Error('the source input is required');
  const threshold = numberValue(input, 'threshold');
  const minShot = numberValue(input, 'min_shot');
  if (!(threshold > 0 && threshold < 1)) {
    throw new ToolFailure(
      `--threshold ${threshold} is not between 0 and 1`,
      'pass a scene score threshold such as 0.3 (lower finds more cuts)',
    );
  }
  const info = await probeMedia(source.file);
  if (info.video === undefined) {
    throw new ToolFailure('the source has no video stream', 'pass a video asset as --source');
  }
  const cuts = await detectCuts(
    source.file,
    threshold,
    minShot,
    analysisDecode(input, info.video.codec),
  );
  const list: ShotList = {
    source: source.record.id,
    duration_s: round3(info.duration_s),
    threshold,
    shots: shotsFromCuts(cuts, info.duration_s),
  };
  const file = join(input.outDir, 'shots.json');
  writeFileSync(file, `${JSON.stringify(list, null, 2)}\n`);
  return { file, checks: [], settings: { shots: list.shots.length } };
};
