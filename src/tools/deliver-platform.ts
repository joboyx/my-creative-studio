import { join } from 'node:path';
import { type ToolCheckResult, ToolFailure, type ToolRun } from '../core/tools/contract.js';
import type { LoadedSettings } from '../core/settings/schema.js';
import { labelC2pa } from './c2pa.js';
import { deliveryPreflight, freeTarget } from './delivery-rules.js';
import { type EncodeArgs, videoEncodeArgs, withEncodeFilter } from '../core/accel.js';
import {
  type EncoderUsed,
  encodeVideo,
  encoderCheck,
  encoderChoice,
  encoderSettings,
} from './encode.js';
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
 * The share of the preset's audio bit rate cap the AAC encode aims at.
 */
const AAC_TARGET_SHARE = 0.95;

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
 * asks the user and the user has not passed it (`checkFinalGate`). The video is scaled and padded
 * to the preset size, its frame rate capped, and encoded as H.264 under the bit rate cap: with
 * VideoToolbox when this machine has it (`encoder` auto; a failed or over-cap hardware encode goes
 * again in software), else libx264. The audio gets two-pass loudness normalisation (measure,
 * then a linear gain to the target) and AAC. When `c2patool` is installed the file gets a C2PA
 * label; the outcome, or the reason it was skipped, is recorded as `c2pa` in the settings.
 * Checks on the delivered file: size, duration, frame rate, video codec and bit rate, audio
 * codec, sample rate and bit rate, loudness, true peak and the encoder.
 */
export const deliverPlatform: ToolRun = async (input) => {
  const source = input.assets['source'];
  if (source === undefined) throw new Error('the source input is required');
  const preflight = deliveryPreflight(input, source.record.id);
  if ('refused' in preflight) return preflight;

  const platform = String(input.values['platform']);
  const preset = choosePreset(platform, input.settings);
  const deliverable = String(input.values['deliverable']);
  freeTarget(input.projectDir, platform, deliverable, '.mp4');
  const choice = encoderChoice(input);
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
          // ffmpeg's AAC encoder overshoots its target by about 1% on dense sound (measured:
          // 193 kbit/s at -b:a 192k), so it aims 5% under the cap the audio check measures.
          `${Math.floor(preset.audio_bitrate_max_kbps * AAC_TARGET_SHARE)}k`,
          '-ar',
          String(preset.audio_sample_rate),
        ];
  const out = join(input.outDir, `${deliverable}.mp4`);
  const target = { crf: 20, maxKbps: preset.video_bitrate_max_kbps };
  const encode = (args: EncodeArgs) =>
    runMedia('ffmpeg', [
      '-v',
      'error',
      '-y',
      ...args.input,
      '-i',
      file,
      '-map',
      '0:v:0',
      '-vf',
      withEncodeFilter(filters.join(','), args),
      ...args.output,
      ...audio,
      '-map_metadata',
      '-1',
      '-movflags',
      '+faststart',
      out,
    ]);
  let used: EncoderUsed = await encodeVideo(input, choice, target, encode);
  let encoded = await probeMedia(out);
  const kbps = (encoded.video?.bit_rate ?? 0) / 1000;
  // The hardware encoder has no CRF; a file over the cap goes again in software when allowed.
  if (choice === 'auto' && used.name !== 'libx264' && kbps > preset.video_bitrate_max_kbps) {
    await encode(videoEncodeArgs('libx264', target));
    used = {
      name: 'libx264',
      fallback: `the hardware encode was ${round3(kbps)} kbit/s, over the ${preset.video_bitrate_max_kbps} cap`,
    };
    encoded = await probeMedia(out);
  }
  const label = await labelC2pa(
    out,
    input.outDir,
    `${deliverable} for ${preset.label}`,
    source.record.rights,
  );
  const made = label.file === out ? encoded : await probeMedia(label.file);
  const limits = {
    ...socialThresholds(input.settings),
    width,
    height,
    loudness_lufs: preset.loudness_lufs,
    loudness_tolerance_lu: preset.loudness_tolerance_lu,
    true_peak_max_dbtp: preset.true_peak_max_dbtp,
  };
  const analysis = await analyzeMedia(label.file, made, limits);
  return {
    file: label.file,
    checks: [
      sizeCheck(made, limits),
      ...specChecks(made, info, preset),
      loudnessCheck(analysis.loudness, limits),
      truePeakCheck(analysis.loudness, limits),
      encoderCheck(used, made.video?.codec),
    ],
    settings: { ...encoderSettings(used), c2pa: label.c2pa },
    deliver: { platform, deliverable },
  };
};
