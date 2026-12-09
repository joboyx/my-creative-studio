import { renameSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import {
  type ToolCheckResult,
  ToolFailure,
  type ToolRun,
  type ToolRunInput,
  type ToolRunOutput,
} from '../core/tools/contract.js';
import { platformsFolder } from '../core/run-state.js';
import { c2paNotices, labelC2pa } from './c2pa.js';
import { deliveryPreflight, deliveryTarget } from './delivery-rules.js';
import {
  type EncoderChoice,
  type EncoderUsed,
  type FilterStep,
  type PipeArgs,
  analysisDecode,
  encodeVideo,
  encoderCheck,
  encoderChoice,
  encoderSettings,
} from './encode.js';
import { type MediaInfo, analyzeMedia, probeMedia, runMedia } from './ffmpeg.js';
import { sourceFile } from './inputs.js';
import { LOUDNESS_RANGE_LU, loudnessFilter, measureLoudness } from './loudness.js';
import { loudnessCheck, notRun, round3, sizeCheck, truePeakCheck } from './measure.js';
import { type PlatformPreset, sharedPreset } from './platforms.js';
import { type Thresholds, socialThresholds } from './profile.js';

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
 * The most times the audio of a delivery is limited again when its true peak, measured on the
 * encoded file, is over the preset ceiling.
 */
const TRUE_PEAK_RETRIES = 3;

/**
 * How far, in dB, each retry aims under the ceiling past the overshoot it measured.
 */
const TRUE_PEAK_RETRY_MARGIN_DB = 0.3;

/**
 * The audio filters and AAC settings of a delivery: the loudness pass to the preset target under
 * `ceilingDbtp`, then AAC at the preset bit rate and sample rate.
 */
async function audioArgs(
  file: string,
  preset: PlatformPreset,
  ceilingDbtp: number,
): Promise<string[]> {
  return [
    '-af',
    await loudnessFilter(file, {
      lufs: preset.loudness_lufs,
      ceilingDbtp,
      rate: preset.audio_sample_rate,
    }),
    '-c:a',
    'aac',
    '-b:a',
    // ffmpeg's AAC encoder overshoots its target by about 1% on dense sound (measured:
    // 193 kbit/s at -b:a 192k), so it aims 5% under the cap the audio check measures.
    `${Math.floor(preset.audio_bitrate_max_kbps * AAC_TARGET_SHARE)}k`,
    '-ar',
    String(preset.audio_sample_rate),
  ];
}

/**
 * The true peak of the first audio stream of `file`, in dBTP, as the `true_peak` check measures it.
 */
async function truePeakOf(file: string, preset: PlatformPreset): Promise<number> {
  const report = await measureLoudness(
    file,
    `I=${preset.loudness_lufs}:TP=${preset.true_peak_max_dbtp}:LRA=${LOUDNESS_RANGE_LU}`,
  );
  return Number(report?.['input_tp']);
}

/**
 * Writes `out` from the video stream of `video` as it is (no video encode) and the first audio
 * stream of `source` made with the `audio` arguments (`audioArgs`). `video` may be `out` itself:
 * the mux then goes to a side file that replaces `out`.
 */
async function muxNewAudio(
  video: string,
  source: string,
  out: string,
  audio: string[],
): Promise<void> {
  const into = video === out ? join(dirname(out), `remux-${basename(out)}`) : out;
  await runMedia('ffmpeg', [
    ...['-v', 'error', '-y', '-i', video, '-i', source],
    ...['-map', '0:v:0', '-c:v', 'copy', '-map', '1:a:0'],
    ...audio,
    ...['-map_metadata', '-1', '-movflags', '+faststart', into],
  ]);
  if (into !== out) renameSync(into, out);
}

/**
 * Keeps the true peak of the encoded delivery `out` under the preset ceiling. The AAC encode can
 * raise the peaks between samples above what the limiter let through (square-edged sound, such
 * as clipped or synthetic speech, rings after AAC's low pass), so the peak is measured on the
 * encoded file. While it is over, the audio is made again from `source` with the limiter
 * ceiling lowered by the overshoot plus `TRUE_PEAK_RETRY_MARGIN_DB`, and muxed with the video of
 * `out` as it is (no video encode), up to `TRUE_PEAK_RETRIES` times. Returns what it did, for the
 * asset settings; `relimited` is undefined when the first encode was under the ceiling.
 */
async function holdTruePeak(
  source: string,
  out: string,
  preset: PlatformPreset,
): Promise<{ relimited?: string }> {
  const limit = preset.true_peak_max_dbtp;
  const first = await truePeakOf(out, preset);
  if (!(first > limit)) return {};
  let ceiling = limit - TRUE_PEAK_MARGIN_DB;
  let peak = first;
  let passes = 0;
  while (peak > limit && passes < TRUE_PEAK_RETRIES) {
    ceiling -= peak - limit + TRUE_PEAK_RETRY_MARGIN_DB;
    await muxNewAudio(out, source, out, await audioArgs(source, preset, ceiling));
    peak = await truePeakOf(out, preset);
    passes += 1;
  }
  return {
    relimited:
      `the AAC encode raised the true peak to ${round3(first)} dBTP, over ${limit}; ` +
      `limited again at ${round3(ceiling)} dBTP (${passes} ${passes === 1 ? 'pass' : 'passes'}), now ${round3(peak)} dBTP`,
  };
}

/**
 * The filter chain of a delivery: the video fitted inside the preset size (its aspect kept),
 * padded to the size, square pixels, and the frame rate capped. When the fit fills the preset
 * size (the usual case: a 9:16 clip to a 9:16 preset) there is no pad, so every filter has a GPU
 * form and the frames stay on the GPU (`scale_vt` when the size changes); a pad runs on the CPU.
 */
export function deliverySteps(
  video: { width: number; height: number; fps: number },
  preset: Pick<PlatformPreset, 'width' | 'height' | 'fps_max'>,
): FilterStep[] {
  const { width, height } = preset;
  const fps: FilterStep[] =
    video.fps > preset.fps_max
      ? [{ cpu: `fps=${preset.fps_max}`, gpu: `fps=${preset.fps_max}` }]
      : [];
  const scale = Math.min(width / video.width, height / video.height);
  const fills =
    Math.round(video.width * scale) === width && Math.round(video.height * scale) === height;
  if (fills) {
    const resize: FilterStep[] =
      video.width === width && video.height === height
        ? []
        : [{ cpu: `scale=${width}:${height}:flags=lanczos`, gpu: `scale_vt=${width}:${height}` }];
    return [...resize, { cpu: 'setsar=1', gpu: 'setsar=1' }, ...fps];
  }
  return [
    { cpu: `scale=${width}:${height}:force_original_aspect_ratio=decrease:flags=lanczos` },
    { cpu: `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2` },
    { cpu: 'setsar=1', gpu: 'setsar=1' },
    ...fps,
  ];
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
 * The `encoder` check of a delivery whose video stream was copied from the source: it passes when
 * the file is H.264, as `encoderCheck` does for an encode.
 */
function copiedVideoCheck(codec: string | undefined): ToolCheckResult {
  return {
    name: 'encoder',
    value: 'copy',
    threshold: 'h264',
    verdict: codec === 'h264' ? 'pass' : 'fail',
    evidence: `the video of the source met the spec, so it was copied with no encode; the file is ${codec ?? 'not a video'}`,
  };
}

/**
 * What a check that did not pass on the source measured, for the settings that say why a stream
 * was encoded: `video h264 at 8200 kbit/s (h264 ≤ 8000)`, its evidence or else its value.
 */
function missText(check: ToolCheckResult): string {
  const value = check.evidence ?? (check.value === undefined ? check.verdict : String(check.value));
  return `${check.name} ${value}${check.threshold === undefined ? '' : ` (${String(check.threshold)})`}`;
}

/**
 * Which streams of the source already meet `preset`, measured by the checks the delivered file
 * gets: the video when its size, frame rate, codec and bit rate pass and it has no turn to apply;
 * the audio when its codec, sample rate, bit rate, loudness and true peak pass. A stream that
 * meets the spec is copied as it is; only the other is encoded. Each `miss` lists what failed.
 */
async function streamsToCopy(
  file: string,
  info: MediaInfo,
  preset: PlatformPreset,
  limits: Thresholds,
): Promise<{ video: boolean; audio: boolean; videoMiss: string[]; audioMiss: string[] }> {
  const spec = specChecks(info, info, preset);
  const named = (name: string) => spec.filter((check) => check.name === name);
  const videoChecks = [sizeCheck(info, limits), ...named('fps'), ...named('video')];
  const videoMiss = videoChecks.filter((check) => check.verdict !== 'pass').map(missText);
  if (info.video?.rotation !== undefined) videoMiss.push(`rotation ${info.video.rotation}`);
  const audioMiss = named('audio')
    .filter((check) => check.verdict !== 'pass')
    .map(missText);
  // The loudness pass costs a decode of the sound, so it runs only when the rest of it fits.
  if (info.audio !== undefined && audioMiss.length === 0) {
    const report = await measureLoudness(
      file,
      `I=${preset.loudness_lufs}:TP=${preset.true_peak_max_dbtp}:LRA=${LOUDNESS_RANGE_LU}`,
    );
    const measured =
      report === undefined
        ? undefined
        : {
            integrated_lufs: Number(report['input_i']),
            true_peak_dbtp: Number(report['input_tp']),
          };
    for (const check of [loudnessCheck(measured, limits), truePeakCheck(measured, limits)]) {
      if (check.verdict !== 'pass') audioMiss.push(missText(check));
    }
  }
  return {
    video: videoMiss.length === 0,
    audio: info.audio !== undefined && audioMiss.length === 0,
    videoMiss,
    audioMiss,
  };
}

/**
 * Reads `--platform`: one preset name, or several joined with commas (`tiktok,reels,shorts`),
 * each once, in the order given.
 */
function platformList(value: string): string[] {
  return [
    ...new Set(
      value
        .split(',')
        .map((name) => name.trim())
        .filter((name) => name !== ''),
    ),
  ];
}

/**
 * `deliver.platform`: makes the final file of a finished video for one platform preset of
 * `data/platforms.json`, or for several at once (`--platform tiktok,reels,shorts`) when their
 * specs are the same (`sharedPreset`: one size, codecs and loudness target, the lowest caps). The
 * runtime copies it to `deliver/<platform>/<deliverable>.mp4` (for several presets, one file in
 * `deliver/<a>+<b>+<c>/`, recorded as delivered for each) when every check of the file passes. It
 * refuses with `delivery_blocked`, before any work, while a check blocks delivery (the rule of
 * `mycs end`) and when the source is rejected or one of its own checks blocks
 * (`checkSourceDelivery`), and with `final_missing` when the final gate asks the user and the
 * user has not passed it (`checkFinalGate`). A stream of the source that already meets the spec
 * is copied with no encode (`streamsToCopy`); the settings record `video_stream` and
 * `audio_stream` (`copied` or `encoded`, with what was off spec). Otherwise the video is scaled and
 * padded to the preset size, its frame rate capped, and encoded as H.264 under the bit rate cap:
 * with VideoToolbox when this machine has it (`encoder` auto; a failed or over-cap hardware encode
 * goes again in software), else libx264. The audio gets two-pass loudness normalisation (measure,
 * then a linear gain to the target) and AAC; the true peak is measured on the encoded file and,
 * when the AAC encode raised it over the ceiling, the audio is limited again (`holdTruePeak`).
 * When `c2patool` is installed the file gets a C2PA label; the outcome, or the reason it was
 * skipped, is recorded as `c2pa` in the settings. Checks on the delivered file: size, duration,
 * frame rate, video codec and bit rate, audio codec, sample rate and bit rate, loudness, true peak
 * and the encoder.
 */
export const deliverPlatform: ToolRun = async (given) => {
  const source = given.assets['source'];
  if (source === undefined) throw new Error('the source input is required');
  const preflight = deliveryPreflight(given, source.record.id);
  if ('refused' in preflight) return preflight;
  // From here on, the source file is the checked private copy, never the project file.
  const input = preflight.input;

  const platforms = platformList(String(input.values['platform']));
  const preset = sharedPreset(platforms, input.settings);
  const deliverable = String(input.values['deliverable']);
  const target = deliveryTarget(
    input.projectDir,
    preflight.state,
    { folder: platformsFolder(platforms), deliverable, ext: '.mp4', platforms },
    source.record.id,
  );
  if ('refused' in target) return target;
  const made = await platformFile(input, preset, platforms, deliverable, encoderChoice(input));
  return target.supersedes === undefined || made.deliver === undefined
    ? made
    : { ...made, deliver: { ...made.deliver, supersedes: target.supersedes } };
};

/**
 * The video encode of a delivery to `out`, with the `audio` output arguments: the hardware
 * encoder when allowed, and a software encode again when the hardware one went over the bit rate
 * cap. Returns the encoder it used.
 */
async function encodeDelivery(
  input: ToolRunInput,
  choice: EncoderChoice,
  file: string,
  video: NonNullable<MediaInfo['video']>,
  preset: PlatformPreset,
  audio: string[],
  out: string,
): Promise<EncoderUsed> {
  const target = { crf: 20, maxKbps: preset.video_bitrate_max_kbps };
  const encode = (args: PipeArgs) =>
    runMedia('ffmpeg', [
      ...['-v', 'error', '-y', ...args.input, ...args.decode, '-i', file],
      ...['-map', '0:v:0', '-vf', args.chain, ...args.output],
      ...audio,
      ...['-map_metadata', '-1', '-movflags', '+faststart', out],
    ]);
  const steps = deliverySteps(video, preset);
  const chain = { codec: video.codec, rotated: video.rotation !== undefined, steps };
  const used = await encodeVideo(input, choice, target, encode, chain);
  const kbps = ((await probeMedia(out)).video?.bit_rate ?? 0) / 1000;
  // The hardware encoder has no CRF; a file over the cap goes again in software when allowed.
  if (choice === 'auto' && used.name !== 'libx264' && kbps > preset.video_bitrate_max_kbps) {
    const again = await encodeVideo(input, 'software', target, encode, chain);
    return {
      ...again,
      fallback: `the hardware encode was ${round3(kbps)} kbit/s, over the ${preset.video_bitrate_max_kbps} cap`,
    };
  }
  return used;
}

/**
 * The work of `deliver.platform` after its rules passed, for the presets `platforms` that share
 * `preset`: the copy or encode of each stream, the C2PA label and the checks of the delivered
 * file (see `deliverPlatform`). `mycs bench` measures it with `copy` off, so it always encodes.
 */
export async function platformFile(
  input: ToolRunInput,
  preset: PlatformPreset,
  platforms: readonly string[],
  deliverable: string,
  choice: EncoderChoice,
  copy = true,
): Promise<ToolRunOutput> {
  const source = input.assets['source'];
  if (source === undefined) throw new Error('the source input is required');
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
  const limits = {
    ...socialThresholds(input.settings),
    width,
    height,
    loudness_lufs: preset.loudness_lufs,
    loudness_tolerance_lu: preset.loudness_tolerance_lu,
    true_peak_max_dbtp: preset.true_peak_max_dbtp,
  };
  const keep = copy
    ? await streamsToCopy(file, info, preset, limits)
    : { video: false, audio: false, videoMiss: ['the bench encodes'], audioMiss: [] };
  const out = join(input.outDir, `${deliverable}.mp4`);
  const firstCeiling = preset.true_peak_max_dbtp - TRUE_PEAK_MARGIN_DB;
  let used: EncoderUsed | undefined;
  if (keep.video) {
    if (info.audio === undefined || keep.audio) {
      await runMedia('ffmpeg', [
        ...['-v', 'error', '-y', '-i', file, '-map', '0:v:0'],
        ...(info.audio === undefined ? [] : ['-map', '0:a:0']),
        ...['-c', 'copy', '-map_metadata', '-1', '-movflags', '+faststart', out],
      ]);
    } else {
      await muxNewAudio(file, file, out, await audioArgs(file, preset, firstCeiling));
    }
  } else {
    const audio =
      info.audio === undefined
        ? []
        : keep.audio
          ? ['-map', '0:a:0', '-c:a', 'copy']
          : ['-map', '0:a:0', ...(await audioArgs(file, preset, firstCeiling))];
    used = await encodeDelivery(input, choice, file, info.video, preset, audio, out);
  }
  // Copied sound met the true-peak ceiling already; encoded sound is measured again.
  const peak =
    info.audio === undefined || keep.audio ? undefined : await holdTruePeak(file, out, preset);
  const encoded = await probeMedia(out);
  const label = await labelC2pa(
    out,
    input.outDir,
    `${deliverable} for ${preset.label}`,
    source.record.rights,
    input.settings.c2pa_signing,
  );
  const made = label.file === out ? encoded : await probeMedia(label.file);
  const streams = {
    video_stream: keep.video ? 'copied' : 'encoded',
    ...(keep.video ? {} : { video_off_spec: keep.videoMiss.join('; ') }),
    ...(info.audio === undefined
      ? {}
      : {
          audio_stream: keep.audio ? 'copied' : 'encoded',
          ...(keep.audio ? {} : { audio_off_spec: keep.audioMiss.join('; ') }),
        }),
  };
  const analysis = await analyzeMedia(
    label.file,
    made,
    limits,
    analysisDecode(input, made.video?.codec),
  );
  return {
    file: label.file,
    checks: [
      sizeCheck(made, limits),
      ...specChecks(made, info, preset),
      loudnessCheck(analysis.loudness, limits),
      truePeakCheck(analysis.loudness, limits),
      used === undefined
        ? copiedVideoCheck(made.video?.codec)
        : encoderCheck(used, made.video?.codec),
    ],
    settings: {
      ...streams,
      // A copied video has no encoder; `copy` replaces the --encoder choice the run recorded.
      ...(used === undefined ? { encoder: 'copy' } : encoderSettings(used)),
      ...(peak?.relimited === undefined ? {} : { true_peak_relimited: peak.relimited }),
      c2pa: label.c2pa,
    },
    ...c2paNotices(label.c2pa),
    deliver: {
      platform: platformsFolder(platforms),
      deliverable,
      ...(platforms.length > 1 ? { platforms: [...platforms] } : {}),
    },
  };
}
