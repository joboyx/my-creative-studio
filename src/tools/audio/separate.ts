import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { DEVICE_CHOICES, type Device, detectDevices, pickDevice } from '../../core/devices.js';
import { findInstalledFile } from '../../core/installed-file.js';
import { type ToolRun, ToolFailure } from '../../core/tools/contract.js';
import { probeMedia, runMedia } from '../ffmpeg.js';
import { runHelper, uvArgs, uvMissing } from '../helper.js';
import { DURATION_TOLERANCE_S, audioInput } from './clean.js';
import { residualDb, stemsSumCheck } from './compare.js';
import { clippingCheck, decodeMono, durationMatchCheck, measureAudio } from './levels.js';

/**
 * The pinned Python packages of the stem separation helper. uv caches them, so only the first
 * run downloads them (about 1 GB with torch); the model weights (htdemucs, 80 MB) download to the
 * torch cache on the first separation.
 */
export const SEPARATE_PYTHON = {
  python: '3.12',
  packages: [
    'demucs==4.0.1',
    'torch==2.15.0',
    'torchaudio==2.11.1',
    'numpy==2.5.5',
    'soundfile==0.13.1',
  ],
} as const;

/**
 * The four stems of the Demucs models.
 */
export const MODEL_STEMS = ['drums', 'bass', 'other', 'vocals'] as const;

/**
 * The stems a run can return: one of the model's, or `accompaniment` (every stem but vocals).
 */
export const STEMS = [...MODEL_STEMS, 'accompaniment'] as const;

/**
 * The Demucs models the tool takes: `htdemucs` (fast) and `htdemucs_ft` (fine-tuned, about four
 * times slower, a little cleaner).
 */
export const SEPARATE_MODELS = ['htdemucs', 'htdemucs_ft'] as const;

/**
 * The sample rate the stems are compared with the source at, in Hz.
 */
const COMPARE_RATE = 16_000;

/**
 * One separation for a runner: the media file, the folder for one WAV per stem, and the model.
 */
export interface SeparateRequest {
  /**
   * The audio or video file.
   */
  media: string;
  /**
   * The folder to write `drums.wav`, `bass.wav`, `other.wav` and `vocals.wav` into.
   */
  outDir: string;
  /**
   * The Demucs model.
   */
  model: string;
  /**
   * The torch device to ask for; the helper falls back to the CPU when torch cannot use it and
   * writes the device it used to `device.json` in `outDir`.
   */
  device: Device;
}

/**
 * What `device.json` of a separation says: the device asked for, the device used, and why they
 * differ.
 */
interface DeviceUsed {
  asked: string;
  used: string;
  reason?: string;
}

/**
 * The devices of the machine the tool runs on (read once per process).
 */
let machineDevices: Device[] | undefined;
function devicesHere(): Device[] {
  machineDevices ??= detectDevices({
    platform: process.platform,
    arch: process.arch,
    run(command, args) {
      const result = spawnSync(command, args, { encoding: 'utf8', timeout: 10_000 });
      return { code: result.status, stdout: result.stdout ?? '' };
    },
  });
  return machineDevices;
}

/**
 * Runs one separation. The shipped runner starts `python/separate.py` through uv; the test bundle
 * passes a fake one.
 */
export type SeparateRunner = (request: SeparateRequest) => Promise<void>;

/**
 * The shipped runner: Demucs on the CPU through uv.
 */
export const uvSeparate: SeparateRunner = async ({ media, outDir, model, device }) => {
  const script = findInstalledFile(import.meta.url, join('python', 'separate.py'));
  const args = [media, '--out-dir', outDir, '--model', model, '--device', device];
  await runHelper('uv', uvArgs(SEPARATE_PYTHON, script, args), {
    missing: () => uvMissing('audio.separate runs Demucs through uv'),
    failed: (code, last) =>
      new ToolFailure(
        `audio.separate failed (exit ${String(code)}): ${last}`,
        'check that the source has an audio track; the first run needs the network for the model; the lines above on stderr show the full error',
      ),
  });
};

/*
 * The SHA-256 of a file, streamed.
 */
async function fileHash(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/**
 * Makes the `audio.separate` tool around a runner and the device list of the machine: it
 * separates a source once per model into the stem cache of the studio home
 * (`cache/stems/<sha256>-<model>/`), on the GPU when there is one, so each later run for another
 * stem of the same source is quick, and returns one stem as a 16-bit WAV. The device used goes to
 * the record's settings. Checks that all four stems add up to the source (`stems_sum`), the
 * length against the source, and clipped samples.
 */
export function makeSeparate(
  runner: SeparateRunner,
  devices: () => readonly Device[] = devicesHere,
): ToolRun {
  return async (input) => {
    const source = audioInput(input, 'source', 'audio.separate');
    const stem = String(input.values['stem']);
    const model = String(input.values['model']);
    const wanted = String(input.values['device']);
    if (!(DEVICE_CHOICES as readonly string[]).includes(wanted)) {
      throw new ToolFailure(
        `audio.separate has no device "${wanted}"`,
        `use one of: ${DEVICE_CHOICES.join(', ')}`,
      );
    }
    if (!(STEMS as readonly string[]).includes(stem)) {
      throw new ToolFailure(
        `audio.separate has no stem "${stem}"`,
        `use one of: ${STEMS.join(', ')}`,
      );
    }
    if (!(SEPARATE_MODELS as readonly string[]).includes(model)) {
      throw new ToolFailure(
        `audio.separate has no model "${model}"`,
        `use one of: ${SEPARATE_MODELS.join(', ')}`,
      );
    }
    const info = await probeMedia(source.file);
    if (info.audio === undefined) {
      throw new ToolFailure(`${source.record.id} has no audio stream`, 'pass an asset with sound');
    }
    const cache = join(input.home, 'cache', 'stems', `${await fileHash(source.file)}-${model}`);
    const stemFile = (name: string) => join(cache, `${name}.wav`);
    const cached = MODEL_STEMS.every((name) => existsSync(stemFile(name)));
    if (!cached) {
      // Separate into a fresh folder and move it in place, so a stopped run leaves no half cache.
      const work = `${cache}.part-${process.pid}`;
      rmSync(work, { recursive: true, force: true });
      mkdirSync(work, { recursive: true });
      const picked = pickDevice(devices(), wanted as (typeof DEVICE_CHOICES)[number]);
      await runner({ media: source.file, outDir: work, model, device: picked.device });
      if (picked.reason !== undefined) {
        // The helper did not see the asked device: keep why the CPU ran it.
        const used = readDevice(work) ?? { asked: picked.device, used: picked.device };
        writeFileSync(
          join(work, 'device.json'),
          JSON.stringify({ ...used, asked: wanted, reason: used.reason ?? picked.reason }),
        );
      }
      const missing = MODEL_STEMS.filter((name) => !existsSync(join(work, `${name}.wav`)));
      if (missing.length > 0) {
        throw new ToolFailure(
          `the separation wrote no ${missing.join(', ')} stem`,
          'run the tool again; the lines above on stderr show what the helper did',
        );
      }
      rmSync(cache, { recursive: true, force: true });
      renameSync(work, cache);
    }
    const parts =
      stem === 'accompaniment' ? MODEL_STEMS.filter((name) => name !== 'vocals') : [stem];
    const file = join(input.outDir, `${stem}.wav`);
    await runMedia('ffmpeg', [
      ...['-v', 'error', '-y'],
      ...parts.flatMap((name) => ['-i', stemFile(name)]),
      ...(parts.length === 1 ? [] : ['-filter_complex', `amix=inputs=${parts.length}:normalize=0`]),
      ...['-c:a', 'pcm_s16le', file],
    ]);
    const made = await probeMedia(file);
    const levels = await measureAudio(file, made.duration_s, { db: -60, minS: 1 });
    const residual = residualDb(
      await decodeMono(source.file, COMPARE_RATE),
      await Promise.all(MODEL_STEMS.map((name) => decodeMono(stemFile(name), COMPARE_RATE))),
    );
    return {
      file,
      checks: [
        stemsSumCheck(residual, MODEL_STEMS),
        durationMatchCheck(made.duration_s, info.duration_s, DURATION_TOLERANCE_S, 'the source'),
        clippingCheck(levels),
      ],
      parents: [source.record.id],
      settings: {
        stem,
        model,
        separated: cached ? 'cache' : 'new',
        ...deviceSettings(readDevice(cache)),
      },
    };
  };
}

/*
 * The device file a separation left in a folder, or undefined when there is none (a cache made
 * before devices were recorded).
 */
function readDevice(dir: string): DeviceUsed | undefined {
  const file = join(dir, 'device.json');
  if (!existsSync(file)) return undefined;
  return JSON.parse(readFileSync(file, 'utf8')) as DeviceUsed;
}

/*
 * The record settings of the device a separation ran on.
 */
function deviceSettings(used: DeviceUsed | undefined): Record<string, string> {
  if (used === undefined) return {};
  return { device: used.used, ...(used.reason === undefined ? {} : { device_note: used.reason }) };
}

/**
 * `audio.separate` with the shipped Demucs runner.
 */
export const audioSeparate: ToolRun = makeSeparate(uvSeparate);
