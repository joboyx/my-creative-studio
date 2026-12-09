// The filter chain (a high-pass at 80 Hz, then FFT denoise, then loudness to a target) is adapted
// from OpenMontage tools/audio/audio_enhance.py (AGPL-3.0), presets clean_speech and
// noise_reduce; modified: noise tracking on, two-pass loudness with a true-peak limiter, and the
// measured checks of my-creative-studio.
import { join } from 'node:path';
import { type ToolRun, ToolFailure, type ToolRunInput } from '../../core/tools/contract.js';
import { probeMedia, runMedia } from '../ffmpeg.js';
import { numberValue } from '../inputs.js';
import { loudnessFilter } from '../loudness.js';
import { notRun } from '../measure.js';
import { noiseCheck, speechKeptCheck, speechNoise } from './compare.js';
import {
  clippingCheck,
  decodeMono,
  durationMatchCheck,
  loudnessTargetCheck,
  measureAudio,
  truePeakCeilingCheck,
  windowLevels,
} from './levels.js';

/**
 * The sample rate of the audio the audio tools write, in Hz.
 */
export const AUDIO_RATE = 48_000;

/**
 * How far the made loudness may be from the target, in LU.
 */
export const LOUDNESS_TOLERANCE_LU = 1;

/**
 * How far the length of a made file may be from the length it should have, in seconds.
 */
export const DURATION_TOLERANCE_S = 0.1;

/**
 * How far under the true-peak ceiling the loudness pass aims, in dB, so the limiter's own
 * overshoot between samples stays under the ceiling the check measures.
 */
export const PEAK_MARGIN_DB = 0.2;

/**
 * The sample rate the comparing measurements decode at: speech and its noise sit below 8 kHz.
 */
const COMPARE_RATE = 16_000;

/**
 * Returns the asset input `name` with its file, checked to hold audio (an audio file, or a video
 * with a sound track is checked by ffprobe later).
 */
export function audioInput(input: ToolRunInput, name: string, tool: string) {
  const asset = input.assets[name];
  if (asset === undefined) throw new Error(`the ${name} input is required`);
  if (asset.record.type !== 'audio' && asset.record.type !== 'video') {
    throw new ToolFailure(
      `${tool} needs an audio or video asset; ${asset.record.id} is ${asset.record.type}`,
      'pass the asset_id of an audio file or of a video with sound',
    );
  }
  return asset;
}

/**
 * The denoise chain of a clean: a high-pass filter at `highpass` Hz (rumble, handling noise) and
 * `afftdn` with noise tracking at `denoise` dB of reduction; a zero turns a step off.
 */
export function cleanChain(highpass: number, denoise: number): string {
  const steps = [
    ...(highpass > 0 ? [`highpass=f=${highpass}`] : []),
    ...(denoise > 0 ? [`afftdn=nr=${denoise}:nf=-50:tn=1`] : []),
  ];
  return steps.length === 0 ? 'anull' : steps.join(',');
}

/**
 * `audio.clean`: denoises the sound of an audio or video asset and brings it to a target
 * loudness under a true-peak ceiling (two passes), as a 48 kHz 16-bit WAV. Checks the loudness,
 * the true peak, clipped samples, the length against the source, how far the speech stands above
 * the noise floor before and after (`noise`; not run with `denoise` 0, a loudness-only clean),
 * and the speech it kept (`speech_kept`).
 */
export const audioClean: ToolRun = async (input) => {
  const source = audioInput(input, 'source', 'audio.clean');
  const info = await probeMedia(source.file);
  if (info.audio === undefined) {
    throw new ToolFailure(
      `${source.record.id} has no audio stream`,
      'pass an audio file or a video with sound',
    );
  }
  const denoise = numberValue(input, 'denoise');
  const highpass = numberValue(input, 'highpass');
  const lufs = numberValue(input, 'lufs');
  const ceiling = numberValue(input, 'true_peak');
  const denoised = join(input.outDir, 'denoised.wav');
  await runMedia('ffmpeg', [
    ...['-v', 'error', '-y', '-i', source.file, '-map', '0:a:0'],
    ...['-af', cleanChain(highpass, denoise), '-ar', String(AUDIO_RATE), '-c:a', 'pcm_f32le'],
    denoised,
  ]);
  const level = await loudnessFilter(denoised, {
    lufs,
    ceilingDbtp: ceiling - PEAK_MARGIN_DB,
    rate: AUDIO_RATE,
  });
  const file = join(input.outDir, 'clean.wav');
  await runMedia('ffmpeg', [
    ...['-v', 'error', '-y', '-i', denoised, '-af', level],
    ...['-ar', String(AUDIO_RATE), '-c:a', 'pcm_s16le', file],
  ]);
  const made = await probeMedia(file);
  const levels = await measureAudio(file, made.duration_s, { db: -50, minS: 1 });
  const before = windowLevels(await decodeMono(source.file, COMPARE_RATE), COMPARE_RATE);
  const after = windowLevels(await decodeMono(file, COMPARE_RATE), COMPARE_RATE);
  const noiseBefore = speechNoise(before);
  const noiseAfter = speechNoise(after);
  return {
    file,
    checks: [
      loudnessTargetCheck(levels.loudness, lufs, LOUDNESS_TOLERANCE_LU),
      truePeakCeilingCheck(levels.loudness, ceiling),
      clippingCheck(levels),
      durationMatchCheck(made.duration_s, info.duration_s, DURATION_TOLERANCE_S, 'the source'),
      // Loudness alone (a limiter on a loud window) raises the floor with the speech; no denoise
      // means no noise promise to measure.
      denoise === 0
        ? notRun('noise', 'denoise is off (denoise 0): this clean only sets the loudness')
        : noiseCheck(noiseBefore, noiseAfter),
      speechKeptCheck(before, after),
    ],
    settings: {
      filters: cleanChain(highpass, denoise),
      noise_floor_db: { before: noiseBefore.floor_db, after: noiseAfter.floor_db },
    },
  };
};
