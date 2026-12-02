import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { ToolFailure, type ToolRun } from '../core/tools/contract.js';
import { probeMedia, runMedia } from './ffmpeg.js';
import { numberValue, sourceFile } from './inputs.js';

/**
 * Each frame of the sheet fits in a square of this many pixels, keeping its aspect.
 */
const TILE_BOX = 640;

/**
 * The most frames on one row of the sheet.
 */
const COLUMNS = 4;

/**
 * The most frames on one sheet.
 */
const MAX_COUNT = 12;

/**
 * Rounds to an even number of pixels, at least 2.
 */
function even(value: number): number {
  return Math.max(2, Math.round(value / 2) * 2);
}

/**
 * The size of one tile and of the sheet for `count` frames of a `width`x`height` video: each
 * frame fits in a 640-pixel square; up to 4 frames per row.
 */
export function sheetLayout(
  width: number,
  height: number,
  count: number,
): { tile: { w: number; h: number }; columns: number; rows: number } {
  const tile =
    width >= height
      ? { w: TILE_BOX, h: even((TILE_BOX * height) / width) }
      : { w: even((TILE_BOX * width) / height), h: TILE_BOX };
  const columns = Math.min(count, COLUMNS);
  return { tile, columns, rows: Math.ceil(count / columns) };
}

/**
 * `frames.contact`: a PNG contact sheet of `count` frames taken at even steps through a video
 * (the middle of each step, so no first or last frame), in a grid of up to 4 per row. The agent
 * looks at it and records a `looked` check on the video.
 */
export const framesContact: ToolRun = async (input) => {
  const file = sourceFile(input);
  const count = numberValue(input, 'count');
  if (!Number.isInteger(count) || count < 1 || count > MAX_COUNT) {
    throw new ToolFailure(
      `--count ${count} is not a whole number from 1 to ${MAX_COUNT}`,
      `pass --count 1 to ${MAX_COUNT} (3 is the usual sheet)`,
    );
  }
  const info = await probeMedia(file);
  if (info.video === undefined) {
    throw new ToolFailure('the source has no video stream', 'pass a video asset as --source');
  }
  const { tile, columns, rows } = sheetLayout(info.video.width, info.video.height, count);
  const frames = join(input.outDir, 'frames');
  mkdirSync(frames);
  for (let index = 0; index < count; index++) {
    const at = (info.duration_s * (index + 0.5)) / count;
    await runMedia('ffmpeg', [
      '-v',
      'error',
      '-ss',
      at.toFixed(3),
      '-i',
      file,
      '-frames:v',
      '1',
      '-vf',
      `scale=${tile.w}:${tile.h},setsar=1`,
      '-update',
      '1',
      join(frames, `${String(index + 1).padStart(2, '0')}.png`),
    ]);
  }
  const sheet = join(input.outDir, 'contact.png');
  // tile fills the cells of a last, short row with black.
  await runMedia('ffmpeg', [
    '-v',
    'error',
    '-framerate',
    '1',
    '-i',
    join(frames, '%02d.png'),
    '-vf',
    `tile=${columns}x${rows}`,
    '-frames:v',
    '1',
    '-update',
    '1',
    sheet,
  ]);
  return { file: sheet, checks: [] };
};
