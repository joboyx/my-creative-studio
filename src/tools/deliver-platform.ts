import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readEvents } from '../core/log.js';
import { fold } from '../core/projection.js';
import { checkDelivery, checkFinalGate, checkSourceDelivery } from '../core/rules/delivery.js';
import { deliveredPath } from '../core/run-state.js';
import { type ToolCheckResult, ToolFailure, type ToolRun } from '../core/tools/contract.js';
import type { LoadedSettings } from '../core/settings/schema.js';
import { DELIVERABLE_NAME } from '../core/versions.js';
import { refused } from '../core/writer.js';
import { type MediaInfo, analyzeMedia, loudnormReport, probeMedia, runMedia } from './ffmpeg.js';
import { sourceFile } from './inputs.js';
import { loudnessCheck, notRun, round3, sizeCheck, truePeakCheck } from './measure.js';
import { type PlatformPreset, platformNames, platformPreset } from './platforms.js';
import { socialThresholds } from './profile.js';

/**
 * The true peak the loudness pass aims under the preset ceiling, in dB: the AAC encoder can add
 * a few tenths of a dB of peak.
 */
const TRUE_PEAK_MARGIN_DB = 0.5;

/**
 * The loudness range target of the loudness pass, in LU (the loudnorm default).
 */
const LOUDNESS_RANGE_LU = 11;

function choosePreset(name: string, settings: LoadedSettings): PlatformPreset {
  const preset = platformPreset(name, settings);
  if (preset === undefined) {
    throw new ToolFailure(
      `--platform ${name} is not a platform preset`,
      `use --platform ${platformNames().join('|')}`,
    );
  }
  return preset;
}

/**
 * The sample rate the true-peak limiter works at: 4 times 48 kHz, so it also catches most of the
 * peaks between samples that a true-peak meter finds.
 */
const LIMITER_RATE = 192_000;

/**
 * How close to the target, in LU, the limited loudness pass stops correcting its gain, and the
 * most measuring passes it takes.
 */
const LIMITER_TOLERANCE_LU = 0.2;
const LIMITER_PASSES = 4;

/**
 * Measures the audio of `file`, after the filters of `chain` when given, with
 * `loudnorm=print_format=json` and returns its report.
 */
async function measureLoudness(
  file: string,
  target: string,
  chain?: string,
): Promise<Record<string, string> | undefined> {
  const { stderr } = await runMedia('ffmpeg', [
    '-hide_banner',
    '-nostats',
    '-i',
    file,
    '-map',
    '0:a:0',
    '-af',
    `${chain === undefined ? '' : `${chain},`}loudnorm=${target}:print_format=json`,
    '-f',
    'null',
    '-',
  ]);
  return loudnormReport(stderr);
}

/**
 * A gain in dB, then a true-peak limiter at `ceiling` dBTP (an `alimiter` on 4 times oversampled
 * audio, with its auto level off), then the preset sample rate.
 */
function limitedChain(gain: number, ceiling: number, rate: number): string {
  const limit = (10 ** (ceiling / 20)).toFixed(6);
  return (
    `volume=${gain.toFixed(2)}dB,aresample=${LIMITER_RATE},` +
    `alimiter=limit=${limit}:attack=1:release=50:level=false,aresample=${rate}`
  );
}

/**
 * The audio filters of the encode, from a first pass that measures the source. When the linear
 * gain to the preset target keeps the true peak under the ceiling, it is loudnorm's linear mode.
 * Otherwise (short, spiky speech) a linear gain stops at the ceiling, short of the target, and
 * loudnorm's fallback undershoots too, so the gain goes on and a true-peak limiter holds the
 * peaks; limiting takes off some loudness, so the gain is measured again and corrected, up to
 * `LIMITER_PASSES` times, until it is within `LIMITER_TOLERANCE_LU` of the target.
 */
async function loudnessFilter(file: string, preset: PlatformPreset): Promise<string> {
  const ceiling = preset.true_peak_max_dbtp - TRUE_PEAK_MARGIN_DB;
  const target = `I=${preset.loudness_lufs}:TP=${ceiling}:LRA=${LOUDNESS_RANGE_LU}`;
  const measured = await measureLoudness(file, target);
  const input = Number(measured?.['input_i']);
  if (measured === undefined || !Number.isFinite(input)) {
    throw new ToolFailure(
      'the audio of the source is silent, so its loudness cannot be set',
      'deliver a clip with sound, or remove the audio track first',
    );
  }
  let gain = preset.loudness_lufs - input;
  if (Number(measured['input_tp']) + gain <= ceiling) {
    return (
      `loudnorm=${target}:measured_I=${measured['input_i']}:measured_TP=${measured['input_tp']}` +
      `:measured_LRA=${measured['input_lra']}:measured_thresh=${measured['input_thresh']}` +
      `:offset=${measured['target_offset']}:linear=true,aresample=${preset.audio_sample_rate}`
    );
  }
  for (let pass = 0; pass < LIMITER_PASSES; pass++) {
    const limited = await measureLoudness(
      file,
      target,
      limitedChain(gain, ceiling, preset.audio_sample_rate),
    );
    const miss = preset.loudness_lufs - Number(limited?.['input_i']);
    if (!Number.isFinite(miss) || Math.abs(miss) <= LIMITER_TOLERANCE_LU) break;
    gain += miss;
  }
  return limitedChain(gain, ceiling, preset.audio_sample_rate);
}

/**
 * The spec checks of a delivered file against its preset.
 */
function specChecks(made: MediaInfo, source: MediaInfo, preset: PlatformPreset): ToolCheckResult[] {
  const video = made.video;
  const audio = made.audio;
  const frame = 1 / (video?.fps ?? preset.fps_max);
  const kbps = (bits: number | undefined) => (bits === undefined ? undefined : round3(bits / 1000));
  const videoKbps = kbps(video?.bit_rate);
  const audioKbps = kbps(audio?.bit_rate);
  return [
    {
      name: 'duration',
      metric: 's',
      value: round3(made.duration_s),
      threshold: `≤ ${preset.duration_max_s}`,
      verdict:
        made.duration_s <= preset.duration_max_s &&
        Math.abs(made.duration_s - source.duration_s) <= frame + 0.001
          ? 'pass'
          : 'fail',
      evidence: `the source is ${round3(source.duration_s)} s; within one frame of it`,
    },
    video === undefined
      ? notRun('fps', 'no video stream')
      : {
          name: 'fps',
          metric: 'fps',
          value: round3(video.fps),
          threshold: `≤ ${preset.fps_max}`,
          verdict: video.fps <= preset.fps_max ? 'pass' : 'fail',
        },
    video === undefined
      ? notRun('video', 'no video stream')
      : {
          name: 'video',
          metric: 'kbit/s',
          ...(videoKbps === undefined ? {} : { value: videoKbps }),
          threshold: `${preset.video_codec} ≤ ${preset.video_bitrate_max_kbps}`,
          verdict:
            video.codec === preset.video_codec &&
            videoKbps !== undefined &&
            videoKbps <= preset.video_bitrate_max_kbps
              ? 'pass'
              : 'fail',
          evidence: `${video.codec} at ${videoKbps ?? 'an unknown'} kbit/s`,
        },
    audio === undefined
      ? notRun('audio', 'no audio stream')
      : {
          name: 'audio',
          metric: 'kbit/s',
          ...(audioKbps === undefined ? {} : { value: audioKbps }),
          threshold: `${preset.audio_codec} ${preset.audio_sample_rate} Hz ≤ ${preset.audio_bitrate_max_kbps}`,
          verdict:
            audio.codec === preset.audio_codec &&
            audio.sample_rate === preset.audio_sample_rate &&
            audioKbps !== undefined &&
            audioKbps <= preset.audio_bitrate_max_kbps
              ? 'pass'
              : 'fail',
          evidence: `${audio.codec} ${audio.sample_rate} Hz at ${audioKbps ?? 'an unknown'} kbit/s`,
        },
  ];
}

/**
 * `deliver.platform`: encodes a finished video for one platform preset of
 * `data/platforms.json`; the runtime copies it to `deliver/<platform>/<deliverable>.mp4` when
 * every check of the encoded file passes. It refuses with `delivery_blocked`, before any work,
 * while a check blocks delivery (the rule of `mycs end`) and when the source is rejected or one of
 * its own checks blocks (`checkSourceDelivery`), and with `final_missing` when the final gate
 * asks the user and the user has not passed it (`checkFinalGate`). The video is scaled and padded to the preset size, its frame rate capped, and encoded as
 * H.264 under the bit rate cap; the audio gets two-pass loudness normalisation (measure, then a
 * linear gain to the target) and AAC. Checks on the delivered file: size, duration, frame rate,
 * video codec and bit rate, audio codec, sample rate and bit rate, loudness and true peak.
 */
export const deliverPlatform: ToolRun = async (input) => {
  const state = fold(readEvents(input.projectDir), input.run);
  const decision = checkDelivery(state, 'deliver');
  if (!decision.ok) return refused(decision.code, decision.message);
  const source = input.assets['source'];
  if (source === undefined) throw new Error('the source input is required');
  const own = checkSourceDelivery(state, source.record.id);
  if (!own.ok) return refused(own.code, own.message);
  const final = checkFinalGate(state, 'deliver');
  if (!final.ok) return refused(final.code, final.message);

  const platform = String(input.values['platform']);
  const preset = choosePreset(platform, input.settings);
  const deliverable = String(input.values['deliverable']);
  if (!DELIVERABLE_NAME.test(deliverable)) {
    throw new ToolFailure(
      `"${deliverable}" is not a deliverable name`,
      'use lowercase letters, digits and -, such as clip-1',
    );
  }
  const target = deliveredPath({ platform, deliverable }, '.mp4');
  if (existsSync(join(input.projectDir, target))) {
    throw new ToolFailure(
      `${target} exists: a delivered file is never replaced`,
      `move or delete ${target} to deliver this version, or deliver it under another --deliverable name`,
    );
  }
  const file = sourceFile(input);
  const info = await probeMedia(file);
  if (info.video === undefined) {
    throw new ToolFailure('the source has no video stream', 'pass a video asset as --source');
  }
  if (info.duration_s > preset.duration_max_s) {
    throw new ToolFailure(
      `the source is ${round3(info.duration_s)} s; ${preset.label} takes at most ${preset.duration_max_s} s`,
      'cut a shorter clip (mycs run video.cut) and deliver that',
    );
  }

  const { width, height } = preset;
  const filters = [
    `scale=${width}:${height}:force_original_aspect_ratio=decrease:flags=lanczos`,
    `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`,
    'setsar=1',
    ...(info.video.fps > preset.fps_max ? [`fps=${preset.fps_max}`] : []),
  ];
  const audio =
    info.audio === undefined
      ? []
      : [
          '-map',
          '0:a:0',
          '-af',
          await loudnessFilter(file, preset),
          '-c:a',
          'aac',
          '-b:a',
          `${preset.audio_bitrate_max_kbps}k`,
          '-ar',
          String(preset.audio_sample_rate),
        ];
  const out = join(input.outDir, `${deliverable}.mp4`);
  await runMedia('ffmpeg', [
    '-v',
    'error',
    '-i',
    file,
    '-map',
    '0:v:0',
    '-vf',
    filters.join(','),
    '-c:v',
    'libx264',
    '-preset',
    'medium',
    '-crf',
    '20',
    '-maxrate',
    `${preset.video_bitrate_max_kbps}k`,
    '-bufsize',
    `${preset.video_bitrate_max_kbps * 2}k`,
    '-profile:v',
    'high',
    '-pix_fmt',
    'yuv420p',
    ...audio,
    '-map_metadata',
    '-1',
    '-movflags',
    '+faststart',
    out,
  ]);

  const made = await probeMedia(out);
  const limits = {
    ...socialThresholds(input.settings),
    width,
    height,
    loudness_lufs: preset.loudness_lufs,
    loudness_tolerance_lu: preset.loudness_tolerance_lu,
    true_peak_max_dbtp: preset.true_peak_max_dbtp,
  };
  const analysis = await analyzeMedia(out, made, limits);
  return {
    file: out,
    checks: [
      sizeCheck(made, limits),
      ...specChecks(made, info, preset),
      loudnessCheck(analysis.loudness, limits),
      truePeakCheck(analysis.loudness, limits),
    ],
    deliver: { platform, deliverable },
  };
};
