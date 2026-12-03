import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { type Device, devicesHere, pickDevice } from '../core/devices.js';
import type { LoadedSettings } from '../core/settings/schema.js';
import {
  ToolFailure,
  type ToolRun,
  type ToolRunInput,
  type ToolRunOutput,
} from '../core/tools/contract.js';
import { uvSeparate } from './audio/separate.js';
import { runMedia } from './ffmpeg.js';
import { runHelper } from './helper.js';
import { makeCutout, makeUpscale } from './image/local-edit.js';
import { uvImageRunner } from './image/python.js';
import { makeTranscribe, uvRunner } from './transcribe.js';
import { type SubjectsRunner, findSubjects } from './video-reframe.js';

/**
 * One measured path of a model row: the wall clock in seconds, the SSIM of its output against
 * the CPU output (images), and the backend and device that did the work.
 */
export interface MlMeasured {
  /**
   * Wall clock in seconds.
   */
  seconds: number;
  /**
   * SSIM (0 to 1) against the CPU output, when the output is a picture.
   */
  ssim?: number;
  /**
   * The backend and device, such as `mlx-whisper on mps`.
   */
  device: string;
}

/**
 * What a model row measured: the GPU path and the CPU path, or why the row was skipped.
 */
export type MlRowResult =
  { gpu: MlMeasured | null; cpu: MlMeasured | null; note?: string } | { skipped: string };

/**
 * What a model row needs from the bench: the studio home, the settings, a scratch project, the
 * generated landscape sample (1920x1080 H.264 with sound), a tool input maker, a timer and SSIM.
 */
export interface MlBenchContext {
  home: string;
  gpu: LoadedSettings;
  projectDir: string;
  samples: { landscape: string };
  input: (
    settings: LoadedSettings,
    values: ToolRunInput['values'],
    assets: Record<string, { file: string; id?: string }>,
  ) => ToolRunInput;
  time: <T>(step: () => Promise<T>) => Promise<{ seconds: number; value: T }>;
  ssim: (a: string, b: string) => Promise<number>;
}

/**
 * One model step that `mycs bench` measures on the GPU path and on the CPU path.
 */
export interface MlBenchRow {
  id: string;
  label: string;
  run: (context: MlBenchContext) => Promise<MlRowResult>;
}

/**
 * The model steps the rows run, so tests can pass fakes.
 */
export interface MlSteps {
  transcribe: ToolRun;
  cutout: ToolRun;
  upscale: ToolRun;
  subjects: SubjectsRunner;
  separate: typeof uvSeparate;
  /**
   * The devices of the machine.
   */
  devices: () => readonly Device[];
  /**
   * Makes a spoken sample of about a minute into `file`, or returns why it cannot (no speech
   * synthesizer on this machine).
   */
  speech: (file: string) => Promise<string | undefined>;
}

function made(result: Awaited<ReturnType<ToolRun>>): ToolRunOutput {
  if ('refused' in result) throw new Error(`the step was refused: ${result.message}`);
  return result;
}

function deviceOf(output: ToolRunOutput): string {
  const settings = output.settings ?? {};
  return `${String(settings['backend'] ?? 'unknown')} on ${String(settings['device'] ?? 'unknown')}`;
}

/*
 * A frame of the landscape sample, scaled to `width` pixels wide, as a PNG in the project.
 */
async function frame(context: MlBenchContext, name: string, width: number): Promise<string> {
  const file = join(context.projectDir, name);
  await runMedia('ffmpeg', [
    ...['-v', 'error', '-y', '-ss', '1', '-i', context.samples.landscape],
    ...['-frames:v', '1', '-vf', `scale=${width}:-2`, '-update', '1', file],
  ]);
  return file;
}

/*
 * A tool row: one untimed GPU run (it downloads the model and compiles Core ML once), then the
 * timed GPU and CPU runs, and the SSIM of the GPU picture against the CPU picture.
 */
async function imageRow(
  context: MlBenchContext,
  tool: ToolRun,
  values: ToolRunInput['values'],
  image: string,
): Promise<MlRowResult> {
  const step = async (device: string) =>
    made(
      await tool(context.input(context.gpu, { ...values, device }, { source: { file: image } })),
    );
  await step('auto');
  const gpu = await context.time(() => step('auto'));
  const cpu = await context.time(() => step('cpu'));
  return {
    gpu: {
      seconds: gpu.seconds,
      ssim: await context.ssim(gpu.value.file, cpu.value.file),
      device: deviceOf(gpu.value),
    },
    cpu: { seconds: cpu.seconds, device: deviceOf(cpu.value) },
    note: 'one warm-up run first; SSIM of the GPU output against the CPU output',
  };
}

/**
 * The model rows of `mycs bench`: speech to text, background removal, upscale, stem separation
 * and the subject finder of video.reframe, each on the GPU path (`--device auto`) and on the CPU.
 */
export function mlBenchRows(steps: MlSteps): MlBenchRow[] {
  return [
    {
      id: 'speech',
      label: 'Speech to text, about 1 min of speech (model auto: GPU large-v3-turbo, CPU small)',
      run: async (context) => {
        const audio = join(context.projectDir, 'speech.aiff');
        const missing = await steps.speech(audio);
        if (missing !== undefined) return { skipped: missing };
        const step = async (device: string) =>
          made(
            await steps.transcribe(
              context.input(
                context.gpu,
                { model: 'auto', language: 'en', device },
                { source: { file: audio } },
              ),
            ),
          );
        const gpu = await context.time(() => step('auto'));
        const cpu = await context.time(() => step('cpu'));
        return {
          gpu: { seconds: gpu.seconds, device: deviceOf(gpu.value) },
          cpu: { seconds: cpu.seconds, device: deviceOf(cpu.value) },
          note: 'the first run of each model downloads it; run the bench twice for warm numbers',
        };
      },
    },
    {
      id: 'cutout',
      label: 'Background removal, one 1920x1080 frame (rembg isnet-general-use)',
      run: async (context) =>
        imageRow(
          context,
          steps.cutout,
          { model: 'isnet-general-use' },
          await frame(context, 'cutout-source.png', 1920),
        ),
    },
    {
      id: 'upscale',
      label: 'Upscale x4, one 640x360 frame (Real-ESRGAN General x4v3)',
      run: async (context) =>
        imageRow(context, steps.upscale, { scale: 4 }, await frame(context, 'small.png', 640)),
    },
    {
      id: 'stems',
      label: 'Stem separation of the sample sound (Demucs htdemucs)',
      run: async (context) => {
        // The stems tool caches a separation per source; the runner itself does not.
        const step = async (device: Device) => {
          const outDir = mkdtempSync(join(context.projectDir, `stems-${device}-`));
          await steps.separate({
            media: context.samples.landscape,
            outDir,
            model: 'htdemucs',
            device,
          });
        };
        const { device } = pickDevice(steps.devices(), 'auto');
        if (device === 'cpu') return { skipped: 'no NVIDIA or Apple GPU on this machine' };
        const gpu = await context.time(() => step(device));
        const cpu = await context.time(() => step('cpu'));
        return {
          gpu: { seconds: gpu.seconds, device: `demucs on ${device}` },
          cpu: { seconds: cpu.seconds, device: 'demucs on cpu' },
          note: 'the device torch asked for; Demucs falls back to the CPU when torch cannot use it',
        };
      },
    },
    {
      id: 'tracking',
      label: 'Subject finder of video.reframe, the whole sample at 4 samples per second',
      run: async (context) => {
        const step = async (device: 'mps' | 'cpu') =>
          steps.subjects({
            video: context.samples.landscape,
            out: join(mkdtempSync(join(context.projectDir, 'subjects-')), 'subjects.json'),
            fps: 4,
            device,
            home: context.home,
          });
        if (!steps.devices().includes('mps')) {
          return { skipped: 'the Apple Vision path runs on Apple silicon only' };
        }
        // The first Vision run compiles the Swift helper once.
        await step('mps');
        const gpu = await context.time(() => step('mps'));
        const cpu = await context.time(() => step('cpu'));
        return {
          gpu: { seconds: gpu.seconds, device: `${gpu.value.backend} on ${gpu.value.device}` },
          cpu: { seconds: cpu.seconds, device: `${cpu.value.backend} on ${cpu.value.device}` },
          note: 'one warm-up run first (it compiles the Swift helper once)',
        };
      },
    },
  ];
}

/*
 * About a minute of speech from the macOS speech synthesizer.
 */
const SPEECH_TEXT = Array.from(
  { length: 6 },
  () =>
    'The studio cuts a long talk into short clips. Each clip starts on a strong line, ' +
    'keeps the speaker in the frame, and ends before the next idea begins.',
).join(' ');

/**
 * The model steps users run.
 */
export const ML_STEPS: MlSteps = {
  transcribe: makeTranscribe(uvRunner),
  cutout: makeCutout(uvImageRunner),
  upscale: makeUpscale(uvImageRunner),
  subjects: findSubjects,
  separate: uvSeparate,
  devices: devicesHere,
  speech: async (file) => {
    if (process.platform !== 'darwin') return 'no speech synthesizer on this machine (macOS say)';
    await runHelper('say', ['-o', file, SPEECH_TEXT], {
      missing: () => new ToolFailure('say is not on PATH', 'run the bench on macOS'),
      failed: (code, last) =>
        new ToolFailure(`say failed (exit ${String(code)}): ${last}`, 'run the bench again'),
    });
    return undefined;
  },
};
