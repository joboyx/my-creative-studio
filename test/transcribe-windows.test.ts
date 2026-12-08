import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SLOW } from './slow.js';

/*
 * The pure parts of the windows of python/transcribe.py, which keep the memory of a long source
 * at the size of one window: where a window ends, and how its times move to the source. The
 * functions run in Python through uv (no packages); the decode and the models are proven on real
 * audio, not here.
 */

const pythonDir = join(fileURLToPath(new URL('..', import.meta.url)), 'python');
const hasUv = spawnSync('uv', ['--version'], { stdio: 'ignore' }).status === 0;

const CALL = [
  'import json, sys',
  'sys.path.insert(0, sys.argv[1])',
  'import transcribe',
  'print(json.dumps(getattr(transcribe, sys.argv[2])(*json.loads(sys.argv[3]))))',
].join('; ');

/**
 * Calls the function `name` of python/transcribe.py with `args` and returns its JSON result.
 * Python runs with `-B`, so the import writes no `__pycache__` into the checkout.
 */
function call(name: string, ...args: unknown[]): unknown {
  const result = spawnSync(
    'uv',
    [
      'run',
      '--no-project',
      '--python',
      '3.12',
      'python',
      '-B',
      '-c',
      CALL,
      pythonDir,
      name,
      JSON.stringify(args),
    ],
    { encoding: 'utf8' },
  );
  expect(result.status, result.stderr).toBe(0);
  return JSON.parse(result.stdout) as unknown;
}

function chunk(start: number, end: number) {
  return { start, end };
}

describe.skipIf(!hasUv)('pick_cut: where a window ends (needs uv)', SLOW, () => {
  it('cuts in the middle of the longest pause between speech chunks', () => {
    const chunks = [chunk(0, 1000), chunk(1500, 4000), chunk(7000, 9000)];

    expect(call('pick_cut', chunks, 10000)).toBe(5500);
  });

  it('counts the pause before the first chunk and after the last one', () => {
    expect(call('pick_cut', [chunk(3000, 6000)], 7000)).toBe(1500);
    expect(call('pick_cut', [chunk(0, 2000)], 10000)).toBe(6000);
  });

  it('takes the earliest of pauses of the same length', () => {
    const chunks = [chunk(1000, 2000), chunk(3000, 9000)];

    expect(call('pick_cut', chunks, 10000)).toBe(500);
  });

  it('cuts in the middle of a span with no speech', () => {
    expect(call('pick_cut', [], 10000)).toBe(5000);
  });

  it('finds no cut when speech fills the span, also with chunks that touch or overlap', () => {
    expect(call('pick_cut', [chunk(0, 10000)], 10000)).toBeNull();
    expect(call('pick_cut', [chunk(0, 4000), chunk(4000, 10000)], 10000)).toBeNull();
    expect(call('pick_cut', [chunk(0, 6000), chunk(5000, 10000)], 10000)).toBeNull();
  });
});

describe.skipIf(!hasUv)('shift_segments: window times to source times (needs uv)', SLOW, () => {
  const segment = {
    start: 0.5,
    end: 2.125,
    text: 'Hello there.',
    words: [
      { start: 0.5, end: 1, word: 'Hello', prob: 0.9 },
      { start: 1.2, end: 2.125, word: 'there.', prob: 0.75 },
    ],
  };

  it('moves every segment and word time by the window start and keeps the rest', () => {
    expect(call('shift_segments', [segment], 1801.25)).toEqual([
      {
        start: 1801.75,
        end: 1803.375,
        text: 'Hello there.',
        words: [
          { start: 1801.75, end: 1802.25, word: 'Hello', prob: 0.9 },
          { start: 1802.45, end: 1803.375, word: 'there.', prob: 0.75 },
        ],
      },
    ]);
  });

  it('rounds the moved times to the millisecond', () => {
    // A window that starts at sample 28800123 of 16 kHz audio starts at 1800.0076875 s.
    const shifted = call('shift_segments', [segment], 28800123 / 16000) as (typeof segment)[];

    expect(shifted[0]?.start).toBe(1800.508);
    expect(shifted[0]?.words.map((word) => [word.start, word.end])).toEqual([
      [1800.508, 1801.008],
      [1801.208, 1802.133],
    ]);
  });

  it('leaves the times of the first window as they are', () => {
    expect(call('shift_segments', [segment], 0)).toEqual([segment]);
  });
});
