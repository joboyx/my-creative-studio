import { execFileSync, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SLOW } from './slow.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

/*
 * The windows of python/transcribe.py, which keep the memory of a long source at the size of one
 * window: where a window ends, how its times move to the source, and the window loop with its
 * seek decode on short files made here with ffmpeg. The functions run in Python through uv; the
 * models are proven on real audio, not here.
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

/*
 * Runs `transcribe_in_windows` on a file with 2 s windows (3 s read, so 1 s of cut search) and a
 * fixed cut 0.25 s before the nominal end, in place of the voice activity detection, so no model
 * is downloaded. The fake transcriber keeps each window's samples and gives one segment at 0.5 s.
 * Each window is compared with the whole-file decode at its offset, and at the lags of up to 32
 * samples around it. Prints the result as JSON.
 */
const WINDOWS = `
import json, sys
sys.path.insert(0, sys.argv[1])
import numpy as np
import transcribe

transcribe.WINDOW_S = 2
transcribe.CUT_SEARCH_S = 1
transcribe.window_cut = lambda audio, window: window - 4000
media = sys.argv[2]
whole = transcribe.read_audio(media, 0, 60 * transcribe.SAMPLE_RATE, transcribe.first_audio_time(media))
windows = []

def fake_transcriber(audio, language):
    windows.append(audio)
    return "en", [{"start": 0.5, "end": 1.0, "text": "Hello.", "words": []}]

result = transcribe.transcribe_in_windows(media, None, fake_transcriber)

def max_diff(audio, offset):
    reference = whole[offset : offset + len(audio)]
    return float(np.max(np.abs(reference - audio[: len(reference)])))

lengths, max_diffs, best_lags = [], [], []
offset = 0
for audio in windows:
    lengths.append(len(audio))
    max_diffs.append(max_diff(audio, offset))
    lags = [lag for lag in range(-32, 33) if offset + lag >= 0]
    best_lags.append(min(lags, key=lambda lag: max_diff(audio, offset + lag)))
    offset += len(audio)
print(json.dumps({
    "whole": len(whole),
    "lengths": lengths,
    "duration_s": result["duration_s"],
    "starts": [segment["start"] for segment in result["segments"]],
    "max_diffs": max_diffs,
    "best_lags": best_lags,
}))
`;

interface WindowsResult {
  whole: number;
  lengths: number[];
  duration_s: number;
  starts: number[];
  max_diffs: number[];
  best_lags: number[];
}

/**
 * Runs the window loop of python/transcribe.py on `media` with the pinned PyAV of
 * speech.transcribe (src/tools/transcribe.ts) and returns what it measured.
 */
function runWindows(media: string): WindowsResult {
  const result = spawnSync(
    'uv',
    [
      ...['run', '--no-project', '--python', '3.12', '--with', 'av==18.1.1', '--with', 'numpy'],
      ...['python', '-B', '-c', WINDOWS, pythonDir, media],
    ],
    { encoding: 'utf8' },
  );
  expect(result.status, result.stderr).toBe(0);
  return JSON.parse(result.stdout) as WindowsResult;
}

// A 5 s sweep from 100 Hz to 300 Hz, so each offset has samples of its own.
const SWEEP = 'aevalsrc=0.5*sin(2*PI*(100+20*t)*t)';

// The first run of uv downloads PyAV and NumPy.
describe.skipIf(!hasUv)(
  'transcribe_in_windows: the window loop and seek decode (needs uv)',
  { timeout: 120_000 },
  () => {
    let dir: string;

    beforeAll(() => {
      dir = makeTempDir('mycs-windows-');
      // 16 kHz mono 16-bit, so the decode does not resample.
      execFileSync('ffmpeg', [
        ...['-v', 'error', '-f', 'lavfi', '-i', `${SWEEP}:s=16000:d=5`],
        ...['-c:a', 'pcm_s16le', join(dir, 'sweep.wav')],
      ]);
      // 48 kHz AAC, the audio of most video files, which the decode resamples to 16 kHz.
      execFileSync('ffmpeg', [
        ...['-v', 'error', '-f', 'lavfi', '-i', `${SWEEP}:s=48000:d=5`],
        ...['-c:a', 'aac', join(dir, 'sweep.m4a')],
      ]);
    });

    afterAll(() => {
      removeTempDir(dir);
    });

    it('cuts a WAV into windows with the same samples as the whole-file decode', () => {
      expect(runWindows(join(dir, 'sweep.wav'))).toEqual({
        whole: 80000,
        lengths: [28000, 28000, 24000],
        duration_s: 5,
        starts: [0.5, 2.25, 4],
        max_diffs: [0, 0, 0],
        best_lags: [0, 0, 0],
      });
    });

    it('lines up the windows of an AAC file with the whole-file decode at lag 0', () => {
      const result = runWindows(join(dir, 'sweep.m4a'));

      // The AAC frames hold 5.0133 s of audio.
      expect(result).toMatchObject({
        whole: 80213,
        lengths: [28000, 28000, 24213],
        duration_s: 5.013,
        starts: [0.5, 2.25, 4],
        best_lags: [0, 0, 0],
      });
      // The first window is the start of the same decode. A later window starts its resampler on
      // a frame time that is not a whole 16 kHz sample, so its samples differ by a phase under one
      // sample: at most 0.03 here, where a shift of one whole sample changes a 300 Hz sample of
      // amplitude 0.5 by up to 0.059.
      expect(result.max_diffs[0]).toBe(0);
      expect(result.max_diffs[1]).toBeLessThan(0.03);
      expect(result.max_diffs[2]).toBeLessThan(0.03);
    });
  },
);
