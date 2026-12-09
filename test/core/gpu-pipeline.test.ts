import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { fillRefs, runBatch } from '../../src/cli/commands/batch.js';
import { encodersCacheFile, type VideoEncoders } from '../../src/core/accel.js';
import {
  type MachineProfile,
  poolLimit,
  renderConcurrency,
  throughputKnee,
  writeProfile,
} from '../../src/core/machine-profile.js';
import { playablePath } from '../../src/core/playable.js';
import { runPool } from '../../src/core/pool.js';
import type { AssetRecord } from '../../src/core/schema/asset.js';
import type { BenchRow } from '../../src/tools/bench/rows.js';
import { measurePool, runBench } from '../../src/tools/bench/run.js';
import { deliverySteps } from '../../src/tools/deliver-platform.js';
import { type PipeArgs, encodeVideo, stepAudio, stepOutput } from '../../src/tools/encode.js';
import { previewSize } from '../../src/tools/preview.js';
import { tempProject } from './builders.js';

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function tempDir(): string {
  const { dir, cleanup } = tempProject();
  cleanups.push(cleanup);
  return dir;
}

/**
 * A promise that resolves after `ms` milliseconds.
 */
function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('runPool', () => {
  it('runs at most `limit` items at once and returns results in item order', async () => {
    let running = 0;
    let most = 0;
    const started: number[] = [];
    const results = await runPool([30, 5, 20, 5, 10], 2, async (ms, index) => {
      started.push(index);
      running++;
      most = Math.max(most, running);
      await wait(ms);
      running--;
      return `item ${index}`;
    });

    expect(most).toBe(2);
    expect(started).toEqual([0, 1, 2, 3, 4]);
    expect(results).toEqual(['item 0', 'item 1', 'item 2', 'item 3', 'item 4']);
  });

  it('starts no new item once shouldStart says no, and marks the rest skipped', async () => {
    let stop = false;
    const results = await runPool(
      ['a', 'b', 'c', 'd'],
      1,
      async (item) => {
        if (item === 'b') stop = true;
        return `ran ${item}`;
      },
      { shouldStart: () => !stop, skipped: (item) => `skipped ${item}` },
    );

    expect(results).toEqual(['ran a', 'ran b', 'skipped c', 'skipped d']);
  });

  it('rethrows the first error after the running items end', async () => {
    const ended: string[] = [];
    const pool = runPool(['slow', 'bad'], 2, async (item) => {
      if (item === 'bad') throw new Error('ffmpeg failed');
      await wait(20);
      ended.push(item);
    });

    await expect(pool).rejects.toThrow('ffmpeg failed');
    expect(ended).toEqual(['slow']);
  });
});

describe('throughputKnee', () => {
  it('picks the job count after which a job more adds less than 10 % throughput', () => {
    expect(
      throughputKnee([
        { jobs: 1, seconds: 2 },
        { jobs: 2, seconds: 2.2 },
        { jobs: 3, seconds: 3.2 },
        { jobs: 4, seconds: 4.4 },
      ]),
    ).toBe(2);
    expect(
      throughputKnee([
        { jobs: 1, seconds: 3 },
        { jobs: 2, seconds: 5.9 },
      ]),
    ).toBe(1);
    expect(throughputKnee([])).toBe(1);
  });
});

/**
 * A machine profile with a measured pool of `jobs`.
 */
function profile(jobs: number): MachineProfile {
  return {
    measured_at: '2026-12-03T00:00:00.000Z',
    ffmpeg: 'ffmpeg 8.0',
    platform: 'darwin',
    arch: 'arm64',
    cpu: 'Example CPU',
    sample_s: 10,
    rows: [],
    pool: { jobs, runs: [] },
    analysis_decode: 'software',
  };
}

describe('poolLimit', () => {
  it('uses the measured job count, else a default per machine, capped by the setting', () => {
    const home = tempDir();

    expect(poolLimit(home, undefined, 'darwin', 'arm64', 12)).toEqual({
      jobs: 2,
      from: 'Apple Silicon default (run mycs bench to measure)',
    });
    expect(poolLimit(home, undefined, 'linux', 'x64', 16).jobs).toBe(4);
    expect(poolLimit(home, undefined, 'linux', 'x64', 2).jobs).toBe(1);
    writeProfile(home, profile(3));
    expect(poolLimit(home, undefined, 'darwin', 'arm64', 12)).toEqual({
      jobs: 3,
      from: 'measured by mycs bench',
    });
    expect(poolLimit(home, 1, 'darwin', 'arm64', 12)).toEqual({
      jobs: 1,
      from: 'the setting jobs',
    });
  });
});

describe('renderConcurrency', () => {
  // A machine whose sysctl prints `performance` (exit 0), or fails when it is undefined.
  const machine = (platform: NodeJS.Platform, arch: string, performance?: string) => ({
    platform,
    arch,
    run: (command: string, args: string[]) =>
      command === 'sysctl' &&
      args.join(' ') === '-n hw.perflevel0.logicalcpu' &&
      performance !== undefined
        ? { code: 0, stdout: performance }
        : { code: 1, stdout: '' },
  });

  it('uses half the performance cores on Apple Silicon, else half the cores, from 1 up to 8', () => {
    expect(renderConcurrency(machine('linux', 'x64'), 32)).toBe(8);
    expect(renderConcurrency(machine('darwin', 'arm64', '24\n'), 32)).toBe(8);
    expect(renderConcurrency(machine('darwin', 'arm64', '5\n'), 15)).toBe(2);
    expect(renderConcurrency(machine('darwin', 'arm64', '1\n'), 8)).toBe(1);
    expect(renderConcurrency(machine('darwin', 'arm64'), 8)).toBe(4);
    expect(renderConcurrency(machine('linux', 'x64', '5\n'), 16)).toBe(8);
    expect(renderConcurrency(machine('linux', 'x64'), 1)).toBe(1);
  });
});

describe('previewSize and playablePath', () => {
  it('scales the longest side to 960 on even pixels, never up', () => {
    expect(previewSize(1080, 1920)).toEqual({ width: 540, height: 960 });
    expect(previewSize(1920, 1080)).toEqual({ width: 960, height: 540 });
    expect(previewSize(1001, 333)).toEqual({ width: 960, height: 320 });
    expect(previewSize(640, 360)).toEqual({ width: 640, height: 360 });
  });

  it('plays the preview of an intermediate, else the file itself', () => {
    const record = (settings: Record<string, unknown>): AssetRecord => ({
      v: 1,
      id: 'as_01J00000000000000000000000',
      path: 'assets/video.edit/as_01J00000000000000000000000.mov',
      type: 'video',
      hash: `sha256:${'ab'.repeat(32)}`,
      parents: [],
      made: { tool: 'video.cut', deterministic: true, settings },
      cost_usd: 0,
      rights: { source: null, licence: 'own', ai_made: false, people: [] },
    });

    expect(
      playablePath(
        record({ preview: 'assets/video.edit/as_01J00000000000000000000000.preview.mp4' }),
      ),
    ).toBe('assets/video.edit/as_01J00000000000000000000000.preview.mp4');
    expect(playablePath(record({}))).toBe('assets/video.edit/as_01J00000000000000000000000.mov');
    expect(playablePath(record({ preview: '../outside.mp4' }))).toBe(
      'assets/video.edit/as_01J00000000000000000000000.mov',
    );
  });
});

describe('stepOutput and stepAudio', () => {
  const prores = { settings: { hook_timeout_s: 10, intermediates: 'prores' as const } };
  const h264 = { settings: { hook_timeout_s: 10 } };
  const aac = ['-c:a', 'aac', '-b:a', '192k'];

  it('writes an intermediate as H.264 .mp4 unless the setting says prores (.mov with PCM sound)', () => {
    // A file path of this machine, with its separator.
    expect(stepOutput(h264, '/out', 'clip', true)).toBe(join('/out', 'clip.mp4'));
    expect(stepAudio(h264, true, aac)).toEqual(aac);
    expect(stepOutput(prores, '/out', 'clip', true)).toBe(join('/out', 'clip.mov'));
    expect(stepAudio(prores, true, aac)).toEqual(['-c:a', 'pcm_s16le', '-ar', '48000']);
    expect(stepOutput(prores, '/out', 'final', false)).toBe(join('/out', 'final.mp4'));
  });
});

describe('deliverySteps', () => {
  const reels = { width: 1080, height: 1920, fps_max: 30 };

  it('keeps a filling resize on the GPU and pads on the CPU', () => {
    expect(deliverySteps({ width: 2160, height: 3840, fps: 60 }, reels)).toEqual([
      { cpu: 'scale=1080:1920:flags=lanczos', gpu: 'scale_vt=1080:1920' },
      { cpu: 'setsar=1', gpu: 'setsar=1' },
      { cpu: 'fps=30', gpu: 'fps=30' },
    ]);
    expect(deliverySteps({ width: 1080, height: 1920, fps: 30 }, reels)).toEqual([
      { cpu: 'setsar=1', gpu: 'setsar=1' },
    ]);
    expect(deliverySteps({ width: 1920, height: 1080, fps: 30 }, reels)).toEqual([
      { cpu: 'scale=1080:1920:force_original_aspect_ratio=decrease:flags=lanczos' },
      { cpu: 'pad=1080:1920:(ow-iw)/2:(oh-ih)/2' },
      { cpu: 'setsar=1', gpu: 'setsar=1' },
    ]);
  });
});

/**
 * The first line ffmpeg prints for `-version`, as `machineEncoders` reads it.
 */
function ffmpegVersion(): string {
  const result = spawnSync('ffmpeg', ['-hide_banner', '-version'], { encoding: 'utf8' });
  return result.stdout.split('\n')[0]?.trim() ?? '';
}

/**
 * A studio home whose encoder cache says this machine has VideoToolbox H.264 and ProRes encode
 * and decodes H.264 on the GPU with scale_vt.
 */
function vtHome(): string {
  const home = tempDir();
  const found: VideoEncoders = {
    ffmpeg: ffmpegVersion(),
    platform: process.platform,
    arch: process.arch,
    checked_at: '2026-12-03T00:00:00.000Z',
    h264: 'h264_videotoolbox',
    hevc: null,
    prores: 'prores_videotoolbox',
    tried: [],
    decode: { hwaccel: 'videotoolbox', codecs: ['h264'], filters: ['scale_vt'], tried: [] },
  };
  mkdirSync(join(home, 'cache'), { recursive: true });
  writeFileSync(encodersCacheFile(home), JSON.stringify(found));
  return home;
}

describe('encodeVideo', () => {
  const steps = [{ cpu: 'scale=1080:1920:flags=lanczos', gpu: 'scale_vt=1080:1920' }];

  it('keeps an all-GPU chain on GPU frames into the H.264 engine, or the ProRes one when set', async () => {
    const home = vtHome();
    const seen: PipeArgs[] = [];
    const encode = async (args: PipeArgs) => {
      seen.push(args);
    };
    const video = { codec: 'h264', steps, intermediate: true };

    const h264 = await encodeVideo(
      { home, settings: { hook_timeout_s: 10 } },
      'auto',
      { crf: 18 },
      encode,
      video,
    );
    const prores = await encodeVideo(
      { home, settings: { hook_timeout_s: 10, intermediates: 'prores' } },
      'auto',
      { crf: 18 },
      encode,
      video,
    );

    expect(h264).toEqual({ name: 'h264_videotoolbox', decoder: 'videotoolbox', gpuFrames: true });
    expect(prores).toEqual({
      name: 'prores_videotoolbox',
      decoder: 'videotoolbox',
      gpuFrames: true,
    });
    expect(seen.map((args) => [args.decode.join(' '), args.chain])).toEqual([
      ['-hwaccel videotoolbox -hwaccel_output_format videotoolbox_vld', 'scale_vt=1080:1920'],
      ['-hwaccel videotoolbox -hwaccel_output_format videotoolbox_vld', 'scale_vt=1080:1920'],
    ]);
  });

  it('falls back to software decode, then to libx264 fed by the hardware decoder', async () => {
    const seen: string[] = [];
    const used = await encodeVideo(
      { home: vtHome(), settings: { hook_timeout_s: 10 } },
      'auto',
      { crf: 18 },
      async (args) => {
        const encoder = args.output[args.output.indexOf('-c:v') + 1] ?? '';
        seen.push(`${encoder} ${args.decode.length > 0 ? 'vt' : 'sw'}`);
        if (encoder === 'h264_videotoolbox') throw new Error('cannot create compression session');
      },
      { codec: 'h264', steps },
    );

    expect(seen).toEqual(['h264_videotoolbox vt', 'h264_videotoolbox sw', 'libx264 vt']);
    expect(used).toEqual({
      name: 'libx264',
      fallback: 'the h264_videotoolbox encode failed: cannot create compression session',
      decoder: 'videotoolbox',
      gpuFrames: false,
      decoderFallback: 'the videotoolbox decode failed: cannot create compression session',
    });
  });

  it('decodes in software and encodes with libx264 when the setting forces software', async () => {
    const seen: PipeArgs[] = [];
    const used = await encodeVideo(
      { home: vtHome(), settings: { hook_timeout_s: 10, video_encoder: 'software' } },
      'auto',
      { crf: 18 },
      async (args) => {
        seen.push(args);
      },
      { codec: 'h264', steps },
    );

    expect(used).toEqual({
      name: 'libx264',
      fallback: 'the setting video_encoder is software',
      decoder: 'software',
      gpuFrames: false,
    });
    expect(seen.map((args) => [args.decode, args.chain])).toEqual([
      [[], 'scale=1080:1920:flags=lanczos'],
    ]);
  });
});

describe('fillRefs', () => {
  it('puts the asset id of an earlier step in place of {N}', () => {
    const done = [{ args: ['run', 'video.cut'], exit: 0, result: { asset_id: 'as_clip' } }];

    expect(fillRefs(['run', 'captions.burn', '--clip', '{1}'], done)).toEqual([
      'run',
      'captions.burn',
      '--clip',
      'as_clip',
    ]);
    expect(() => fillRefs(['--clip', '{2}'], done)).toThrow(
      '{2} names no asset: step 2 of the job has not run or made no asset',
    );
  });
});

describe('runBatch', () => {
  it('runs the jobs side by side, chains each job, and stops new jobs after a refusal', async () => {
    const calls: string[] = [];
    const jobs = await runBatch(
      {
        jobs: [
          {
            id: 'clip-1',
            steps: [
              ['run', 'video.cut'],
              ['run', 'captions.burn', '--clip', '{1}'],
            ],
          },
          { id: 'clip-2', steps: [['run', 'video.cut', '--refuse']] },
          { id: 'clip-3', steps: [['run', 'video.cut']] },
        ],
      },
      1,
      async (args) => {
        calls.push(args.join(' '));
        if (args.includes('--refuse')) {
          return { exit: 3, stdout: '{"refused":true,"code":"gate_open"}', stderr: '' };
        }
        return { exit: 0, stdout: `{"asset_id":"as_${calls.length}"}`, stderr: '' };
      },
    );

    expect(calls).toEqual([
      'run video.cut',
      'run captions.burn --clip as_1',
      'run video.cut --refuse',
    ]);
    expect(jobs.map((job) => [job.id, job.status, job.steps.length])).toEqual([
      ['clip-1', 'done', 2],
      ['clip-2', 'refused', 1],
      ['clip-3', 'skipped', 0],
    ]);
  });
});

describe('runBench', () => {
  /**
   * A bench row that takes `gpu` and `cpu` seconds (as reported, not waited) or throws.
   */
  function row(id: string, gpu: number, cpu: number | null, error?: string): BenchRow {
    return {
      id,
      label: `Row ${id}`,
      async run() {
        if (error !== undefined) throw new Error(error);
        return {
          gpu: { seconds: gpu, device: 'example engine' },
          cpu: cpu === null ? null : { seconds: cpu, device: 'software' },
        };
      },
    };
  }

  it('records each row, a failed row with its error, and picks the faster analysis decode', async () => {
    const profile = await runBench({
      home: tempDir(),
      settings: { hook_timeout_s: 10 },
      seconds: 2,
      rows: [
        row('decode.analysis', 0.21234, 0.5),
        row('encode.example', 1, null),
        row('broken', 1, 1, 'no engine'),
        row('not-asked', 1, 1),
      ],
      only: ['decode.analysis', 'encode.example', 'broken'],
      pool: false,
      ffmpeg: 'ffmpeg 8.0',
      scaffoldMotion: () => 'work/motion/bench',
      makeSamples: async (dir) => ({ landscape: join(dir, 'a.mp4'), vertical: join(dir, 'b.mov') }),
      now: () => new Date('2026-12-03T00:00:00Z'),
    });

    expect(profile.rows).toEqual([
      {
        id: 'decode.analysis',
        label: 'Row decode.analysis',
        gpu: { seconds: 0.212, device: 'example engine' },
        cpu: { seconds: 0.5, device: 'software' },
      },
      {
        id: 'encode.example',
        label: 'Row encode.example',
        gpu: { seconds: 1, device: 'example engine' },
        cpu: null,
      },
      { id: 'broken', label: 'Row broken', gpu: null, cpu: null, error: 'no engine' },
    ]);
    expect(profile).toMatchObject({
      measured_at: '2026-12-03T00:00:00.000Z',
      sample_s: 2,
      pool: null,
      analysis_decode: 'videotoolbox',
    });
  });

  it('gives a row its inputs with the asset type of each file, so an image tool takes a frame', async () => {
    const types: string[] = [];
    const typed: BenchRow = {
      id: 'typed',
      label: 'Row typed',
      async run(context) {
        const made = context.input(
          context.gpu,
          {},
          {
            frame: { file: join(context.projectDir, 'frame.png') },
            sound: { file: join(context.projectDir, 'speech.wav') },
            clip: { file: context.samples.landscape },
          },
        );
        types.push(...Object.values(made.assets).map((asset) => asset.record.type));
        return { skipped: 'types only' };
      },
    };

    await runBench({
      home: tempDir(),
      settings: { hook_timeout_s: 10 },
      seconds: 2,
      rows: [typed],
      only: [],
      pool: false,
      ffmpeg: 'ffmpeg 8.0',
      scaffoldMotion: () => 'work/motion/bench',
      makeSamples: async (dir) => ({ landscape: join(dir, 'a.mp4'), vertical: join(dir, 'b.mov') }),
    });

    expect(types).toEqual(['image', 'audio', 'video']);
  });

  it('measures the pool with 1 to 4 jobs side by side and keeps the knee', async () => {
    let running = 0;
    const seconds = [1, 1.05, 1.3, 2.6];
    const pool = await measurePool(
      async () => {
        running++;
      },
      {
        time: async (step) => {
          running = 0;
          await step();
          return { seconds: seconds[running - 1] ?? 0, value: undefined };
        },
      } as Parameters<typeof measurePool>[1],
    );

    expect(pool).toEqual({
      jobs: 3,
      runs: [
        { jobs: 1, seconds: 1 },
        { jobs: 2, seconds: 1.05 },
        { jobs: 3, seconds: 1.3 },
        { jobs: 4, seconds: 2.6 },
      ],
    });
  });
});
