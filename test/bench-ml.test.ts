import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Device } from '../src/core/devices.js';
import type { LoadedSettings } from '../src/core/settings/schema.js';
import type { ToolRun, ToolRunInput } from '../src/core/tools/contract.js';
import { type MlBenchContext, type MlSteps, mlBenchRows } from '../src/tools/bench-ml.js';
import { SLOW } from './slow.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

let dir: string;
let calls: string[];

beforeEach(() => {
  dir = makeTempDir('mycs-bench-ml-');
  calls = [];
});

afterEach(() => {
  removeTempDir(dir);
});

/*
 * A fake model tool: it records the device it was asked for and reports the backend a real
 * Apple machine would use for `auto`.
 */
function fakeTool(name: string, gpuBackend: string): ToolRun {
  return async (input) => {
    const device = String(input.values['device']);
    calls.push(`${name} ${device}`);
    return {
      file: join(input.outDir, `${name}-${device}.png`),
      checks: [],
      settings:
        device === 'cpu'
          ? { backend: 'onnxruntime-cpu', device: 'cpu' }
          : { backend: gpuBackend, device: 'mps' },
    };
  };
}

function steps(devices: Device[], speech?: string): MlSteps {
  return {
    transcribe: fakeTool('transcribe', 'mlx-whisper'),
    cutout: fakeTool('cutout', 'onnxruntime-coreml'),
    upscale: fakeTool('upscale', 'onnxruntime-coreml'),
    subjects: async (request) => {
      calls.push(`subjects ${request.device}`);
      return request.device === 'mps'
        ? { backend: 'apple-vision', device: 'mps' }
        : { backend: 'opencv', device: 'cpu' };
    },
    separate: async (request) => void calls.push(`separate ${request.device}`),
    devices: () => devices,
    speech: async () => speech,
  };
}

/*
 * A bench context whose timer reports 2 s for every GPU run and 10 s for every CPU run, and whose
 * SSIM is 0.999, around a 2 s test pattern made with ffmpeg.
 */
function context(): MlBenchContext {
  // Made once per test: every row gets its own context, and ffmpeg never replaces a file.
  const landscape = join(dir, 'landscape.mp4');
  if (!existsSync(landscape)) {
    execFileSync('ffmpeg', [
      ...['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1920x1080:r=25:d=2'],
      ...['-pix_fmt', 'yuv420p', landscape],
    ]);
  }
  let runs = 0;
  return {
    home: join(dir, 'home'),
    gpu: {} as LoadedSettings,
    projectDir: dir,
    samples: { landscape },
    input: (settings, values, assets): ToolRunInput =>
      ({ projectDir: dir, run: 'bench', values, assets, outDir: dir, settings, home: '' }) as never,
    time: async (step) => {
      runs++;
      return { seconds: runs % 2 === 1 ? 2 : 10, value: await step() };
    },
    ssim: async () => 0.999,
  };
}

describe('the model rows of mycs bench', SLOW, () => {
  it('measures each step on the GPU path and on the CPU, with the device that did the work', async () => {
    const results = Object.fromEntries(
      await Promise.all(
        mlBenchRows(steps(['mps', 'cpu'])).map(async (row) => [row.id, await row.run(context())]),
      ),
    );

    expect(results).toEqual({
      speech: {
        gpu: { seconds: 2, device: 'mlx-whisper on mps' },
        cpu: { seconds: 10, device: 'onnxruntime-cpu on cpu' },
        note: 'the first run of each model downloads it; run the bench twice for warm numbers',
      },
      cutout: {
        gpu: { seconds: 2, ssim: 0.999, device: 'onnxruntime-coreml on mps' },
        cpu: { seconds: 10, device: 'onnxruntime-cpu on cpu' },
        note: 'one warm-up run first; SSIM of the GPU output against the CPU output',
      },
      upscale: {
        gpu: { seconds: 2, ssim: 0.999, device: 'onnxruntime-coreml on mps' },
        cpu: { seconds: 10, device: 'onnxruntime-cpu on cpu' },
        note: 'one warm-up run first; SSIM of the GPU output against the CPU output',
      },
      stems: {
        gpu: { seconds: 2, device: 'demucs on mps' },
        cpu: { seconds: 10, device: 'demucs on cpu' },
        note: 'the device torch asked for; Demucs falls back to the CPU when torch cannot use it',
      },
      tracking: {
        gpu: { seconds: 2, device: 'apple-vision on mps' },
        cpu: { seconds: 10, device: 'opencv on cpu' },
        note: 'one warm-up run first (it compiles the Swift helper once)',
      },
    });
    expect(calls.filter((call) => call.startsWith('cutout'))).toEqual([
      'cutout auto',
      'cutout auto',
      'cutout cpu',
    ]);
  });

  it('skips the rows this machine cannot measure, with the reason', async () => {
    const rows = mlBenchRows(steps(['cpu'], 'no speech synthesizer on this machine (macOS say)'));
    const results = Object.fromEntries(
      await Promise.all(
        rows
          .filter((row) => ['speech', 'stems', 'tracking'].includes(row.id))
          .map(async (row) => [row.id, await row.run(context())]),
      ),
    );

    expect(results).toEqual({
      speech: { skipped: 'no speech synthesizer on this machine (macOS say)' },
      stems: { skipped: 'no NVIDIA or Apple GPU on this machine' },
      tracking: { skipped: 'the Apple Vision path runs on Apple silicon only' },
    });
    expect(calls).toEqual([]);
  });
});
