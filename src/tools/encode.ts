import { join } from 'node:path';
import {
  type DecodeChoice,
  type EncodeArgs,
  HW_VIDEO_ENV,
  type VideoEncoders,
  type VideoTarget,
  chooseDecode,
  chooseH264,
  machineEncoders,
  softwareForced,
  videoEncodeArgs,
} from '../core/accel.js';
import { readProfile } from '../core/machine-profile.js';
import { type ToolCheckResult, ToolFailure, type ToolRunInput } from '../core/tools/contract.js';

/**
 * Which H.264 encoder an encode asks for: `auto` uses the hardware encoder this machine has (see
 * `chooseH264`) and falls back to software, `hardware` needs it (no encoder or a failed encode
 * is an error), `software` is libx264.
 */
export type EncoderChoice = 'auto' | 'hardware' | 'software';

/**
 * The encoder choices a tool takes as `--encoder`.
 */
export const ENCODER_CHOICES: readonly EncoderChoice[] = ['auto', 'hardware', 'software'];

/**
 * Reads the `encoder` input of a tool; throws a ToolFailure for a value that is not a choice.
 */
export function encoderChoice(input: Pick<ToolRunInput, 'values'>): EncoderChoice {
  const choice = String(input.values['encoder'] ?? 'auto') as EncoderChoice;
  if (!ENCODER_CHOICES.includes(choice)) {
    throw new ToolFailure(
      `--encoder ${choice} is not an encoder choice`,
      `use --encoder ${ENCODER_CHOICES.join('|')}`,
    );
  }
  return choice;
}

/**
 * What an encode used, recorded in the asset's settings: the ffmpeg encoder name and why software
 * made the file when hardware was allowed; the decoder of the video input, whether the frames
 * stayed on the GPU, and why software decoded when hardware was tried.
 */
export interface EncoderUsed {
  /**
   * The ffmpeg encoder, such as `h264_videotoolbox`, `prores_videotoolbox` or `libx264`.
   */
  name: string;
  /**
   * Why software encoded the file, or undefined.
   */
  fallback?: string;
  /**
   * The decoder of the video input (`videotoolbox` or `software`), when the tool said its input.
   */
  decoder?: string;
  /**
   * True when the frames stayed on the GPU from the decoder to the encoder.
   */
  gpuFrames?: boolean;
  /**
   * Why software decoded after a hardware decode failed, or undefined.
   */
  decoderFallback?: string;
}

/**
 * The settings fields that record an encode: `encoder` (with `encoder_fallback` and the reason
 * when software made the file), `decoder` (`videotoolbox` or `software`), `frames` (`gpu` when
 * they never left the GPU, else `system`) and `decoder_fallback`.
 */
export function encoderSettings(used: EncoderUsed): Record<string, string> {
  return {
    encoder: used.name,
    ...(used.fallback === undefined ? {} : { encoder_fallback: used.fallback }),
    ...(used.decoder === undefined ? {} : { decoder: used.decoder }),
    ...(used.decoder === undefined ? {} : { frames: used.gpuFrames === true ? 'gpu' : 'system' }),
    ...(used.decoderFallback === undefined ? {} : { decoder_fallback: used.decoderFallback }),
  };
}

/**
 * One filter of a video chain: its CPU form, and its GPU form when it has one (`scale_vt` for
 * `scale`; filters that only change metadata or drop frames, such as `setsar` and `fps`, run on
 * GPU frames as they are).
 */
export interface FilterStep {
  /**
   * The filter on frames in system memory.
   */
  cpu: string;
  /**
   * The filter on VideoToolbox GPU frames, or undefined when it has none.
   */
  gpu?: string;
}

/**
 * The video input of an encode: its codec and turn (from ffprobe), the filter chain, and whether
 * the output only feeds a later step (an intermediate: H.264, or ProRes with the setting
 * `intermediates: prores`).
 */
export interface VideoInput {
  /**
   * The codec of the input video stream, such as `h264`.
   */
  codec?: string | undefined;
  /**
   * True when the input carries a turn (a phone video).
   */
  rotated?: boolean | undefined;
  /**
   * The filter chain from the decoder to the encoder.
   */
  steps: readonly FilterStep[];
  /**
   * True for an intermediate file.
   */
  intermediate?: boolean;
}

/**
 * The ffmpeg arguments of one encode attempt: `decode` goes just before the `-i` of the video
 * input, `input` before the first `-i`, `chain` is the whole filter chain (the steps in their CPU
 * or GPU form, then the encoder's own filter), and `output` holds the codec options.
 */
export interface PipeArgs extends EncodeArgs {
  decode: string[];
  chain: string;
}

/**
 * True when the run writes ProRes intermediates: only with the setting `intermediates: prores`.
 * The default is hardware H.264, which measured faster end to end on Apple Silicon (a ProRes
 * clip makes the CPU caption overlay slower and needs a preview encode for the page).
 */
export function proresIntermediates(input: Pick<ToolRunInput, 'settings'>): boolean {
  return input.settings.intermediates === 'prores';
}

/**
 * The output file of a step: `<dir>/<base>.mov` for a ProRes intermediate, else `.mp4`.
 */
export function stepOutput(
  input: Pick<ToolRunInput, 'settings'>,
  dir: string,
  base: string,
  intermediate: boolean,
): string {
  return join(dir, `${base}${intermediate && proresIntermediates(input) ? '.mov' : '.mp4'}`);
}

/**
 * The audio codec options of a step's output: 16-bit PCM at 48 kHz in a ProRes intermediate (no
 * lossy audio before the delivery), else `aac`.
 */
export function stepAudio(
  input: Pick<ToolRunInput, 'settings'>,
  intermediate: boolean,
  aac: readonly string[],
): string[] {
  return intermediate && proresIntermediates(input)
    ? ['-c:a', 'pcm_s16le', '-ar', '48000']
    : [...aac];
}

/**
 * One encode attempt: an encoder and the decode of the video input.
 */
interface Attempt {
  encoder: string;
  decode: DecodeChoice;
}

/**
 * The filter chain of an attempt: each step in its GPU form when the frames stay on the GPU.
 */
function chainOf(steps: readonly FilterStep[], gpu: boolean, args: EncodeArgs): string {
  const chain = steps.map((step) => (gpu ? (step.gpu ?? step.cpu) : step.cpu)).join(',');
  if (args.filter === undefined) return chain;
  return chain === '' ? args.filter : `${chain},${args.filter}`;
}

/**
 * The attempts of one encode, in order: each encoder with the hardware decode first and software
 * decode after it (when hardware decode applies to the input), then the next encoder.
 */
function attemptsOf(
  encoders: readonly string[],
  found: VideoEncoders | undefined,
  forced: string | undefined,
  video: VideoInput | undefined,
): Attempt[] {
  return encoders.flatMap((encoder) => {
    const software: DecodeChoice = {
      decoder: 'software',
      gpu: false,
      input: [],
      ...(forced === undefined ? {} : { reason: forced }),
    };
    if (video === undefined) return [{ encoder, decode: software }];
    const decode = chooseDecode(
      found,
      forced,
      {
        codec: video.codec,
        rotated: video.rotated,
        gpuChain: video.steps.every((step) => step.gpu !== undefined),
      },
      encoder,
    );
    return decode.decoder === 'software'
      ? [{ encoder, decode }]
      : [
          { encoder, decode },
          { encoder, decode: software },
        ];
  });
}

/**
 * The encoders an encode tries, in order, with why the first is software when it is.
 */
function encodersFor(
  input: Pick<ToolRunInput, 'home' | 'settings'>,
  choice: EncoderChoice,
  intermediate: boolean,
): { encoders: string[]; found?: VideoEncoders; forced?: string; reason?: string } {
  const forced = softwareForced(input.settings.video_encoder);
  const found = forced === undefined ? machineEncoders({ home: input.home }) : undefined;
  const extra = {
    ...(found === undefined ? {} : { found }),
    ...(forced === undefined ? {} : { forced }),
  };
  if (intermediate && proresIntermediates(input)) {
    const hardware = choice !== 'software' && found?.prores != null ? [found.prores] : [];
    return {
      encoders: [...hardware, 'prores_ks'],
      ...extra,
      ...(hardware.length > 0
        ? {}
        : { reason: forced ?? 'no hardware ProRes encoder passed its test encode' }),
    };
  }
  if (choice === 'software') return { encoders: ['libx264'], ...extra };
  const chosen = chooseH264({ home: input.home, setting: input.settings.video_encoder });
  if (chosen.name === 'libx264') {
    if (choice === 'hardware') {
      throw new ToolFailure(
        `no hardware H.264 encoder to use: ${chosen.reason ?? 'none found'}`,
        `pass --encoder auto or software; mycs doctor shows the encoders (${HW_VIDEO_ENV}=0 and the setting video_encoder turn hardware off)`,
      );
    }
    return {
      encoders: ['libx264'],
      ...extra,
      ...(chosen.reason === undefined ? {} : { reason: chosen.reason }),
    };
  }
  return { encoders: choice === 'hardware' ? [chosen.name] : [chosen.name, 'libx264'], ...extra };
}

/**
 * Runs one video encode on the studio's shared path. The encoder: for a ProRes intermediate (see
 * `VideoInput`) ProRes 422 on the VideoToolbox ProRes engine, else `prores_ks`; otherwise H.264
 * with the hardware encoder of this machine (tested once and cached in the studio home), else
 * libx264. The decoder, when the tool names its video input: VideoToolbox when its test decode
 * passed for the input's codec, with the frames kept on the GPU when every filter has a GPU form
 * and the encoder takes GPU frames (`chooseDecode`), else copied to system memory for the CPU
 * filters; software otherwise. `encode` gets the arguments of each attempt and runs ffmpeg. With
 * `auto`, a failed attempt runs again with software decode, then with the software encoder; with
 * `hardware`, a failed hardware encode is an error. `MYCS_HW_VIDEO=0` or the setting
 * `"video_encoder": "software"` turns hardware encode and decode off.
 */
export async function encodeVideo(
  input: Pick<ToolRunInput, 'home' | 'settings'>,
  choice: EncoderChoice,
  target: VideoTarget,
  encode: (args: PipeArgs) => Promise<unknown>,
  video?: VideoInput,
): Promise<EncoderUsed> {
  const intermediate = video?.intermediate === true;
  const plan = encodersFor(input, choice, intermediate);
  const attempts = attemptsOf(plan.encoders, plan.found, plan.forced, video);
  const first = attempts[0] as Attempt;
  let encoderFailure: string | undefined;
  let decoderFailure: string | undefined;
  let lastError: unknown;
  for (const attempt of attempts) {
    const args = videoEncodeArgs(attempt.encoder, target, attempt.decode.gpu);
    try {
      await encode({
        ...args,
        decode: attempt.decode.input,
        chain: chainOf(video?.steps ?? [], attempt.decode.gpu, args),
      });
    } catch (error) {
      lastError = error;
      const reason = error instanceof Error ? error.message : String(error);
      if (attempt.encoder !== first.encoder || attempt.decode.decoder === 'software') {
        encoderFailure ??= `the ${attempt.encoder} encode failed: ${reason}`;
      } else {
        decoderFailure ??= `the ${attempt.decode.decoder} decode failed: ${reason}`;
      }
      continue;
    }
    const fallback =
      attempt.encoder === first.encoder
        ? plan.reason
        : (encoderFailure ?? decoderFailure ?? plan.reason);
    return {
      name: attempt.encoder,
      ...(fallback === undefined ? {} : { fallback }),
      ...(video === undefined
        ? {}
        : {
            decoder: attempt.decode.decoder,
            gpuFrames: attempt.decode.gpu,
            ...(decoderFailure === undefined ? {} : { decoderFallback: decoderFailure }),
          }),
    };
  }
  throw lastError;
}

/**
 * The `encoder` check of a delivery: which encoder made the file. It passes when the file is
 * H.264 (the spec checks measure the rest); the evidence names a software fallback and its
 * reason.
 */
export function encoderCheck(used: EncoderUsed, codec: string | undefined): ToolCheckResult {
  return {
    name: 'encoder',
    value: used.name,
    threshold: 'h264',
    verdict: codec === 'h264' ? 'pass' : 'fail',
    evidence:
      used.fallback === undefined
        ? `encoded with ${used.name}; the file is ${codec ?? 'not a video'}`
        : `encoded with ${used.name} (${used.fallback}); the file is ${codec ?? 'not a video'}`,
  };
}

/**
 * The decode options of an analysis pass (a contact sheet, black and freeze detection, a caption
 * check): these passes run CPU filters, and on Apple Silicon software decode measured faster for
 * them than VideoToolbox decode with the copy to system memory. So they use VideoToolbox only when
 * `mycs bench` measured it faster on this machine (`analysis_decode` in the machine profile) and
 * the decoder passed its test for `codec`; else software.
 */
export function analysisDecode(
  input: Pick<ToolRunInput, 'home' | 'settings'>,
  codec: string | undefined,
): string[] {
  if (readProfile(input.home)?.analysis_decode !== 'videotoolbox') return [];
  const forced = softwareForced(input.settings.video_encoder);
  if (forced !== undefined) return [];
  const found = machineEncoders({ home: input.home });
  const choice = chooseDecode(found, undefined, { codec, gpuChain: false }, 'libx264');
  return choice.input;
}
