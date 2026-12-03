import {
  type EncodeArgs,
  HW_VIDEO_ENV,
  type VideoTarget,
  chooseH264,
  videoEncodeArgs,
} from '../core/accel.js';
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
 * What an encode used, recorded as `encoder` in the asset's settings: the ffmpeg encoder name,
 * and why the software encoder made the file when hardware was allowed.
 */
export interface EncoderUsed {
  /**
   * The ffmpeg encoder, such as `h264_videotoolbox` or `libx264`.
   */
  name: string;
  /**
   * Why software encoded the file, or undefined.
   */
  fallback?: string;
}

/**
 * The settings fields that record an encode: `encoder`, and `encoder_fallback` with the reason
 * when software made the file.
 */
export function encoderSettings(used: EncoderUsed): Record<string, string> {
  return used.fallback === undefined
    ? { encoder: used.name }
    : { encoder: used.name, encoder_fallback: used.fallback };
}

/**
 * Runs one H.264 encode on the studio's shared encoder path: the hardware encoder of this
 * machine (tested once and cached in the studio home), else libx264. `encode` gets the
 * arguments (`input` before the first `-i`, `filter` at the end of the video filter chain,
 * `output` with the codec options) and runs ffmpeg. With `auto`, a failed hardware encode runs
 * again in software; with `hardware`, it is an error. `MYCS_HW_VIDEO=0` or the setting
 * `"video_encoder": "software"` makes `auto` use software.
 */
export async function encodeVideo(
  input: Pick<ToolRunInput, 'home' | 'settings'>,
  choice: EncoderChoice,
  target: VideoTarget,
  encode: (args: EncodeArgs) => Promise<unknown>,
): Promise<EncoderUsed> {
  if (choice === 'software') {
    await encode(videoEncodeArgs('libx264', target));
    return { name: 'libx264' };
  }
  const chosen = chooseH264({ home: input.home, setting: input.settings.video_encoder });
  if (chosen.name === 'libx264') {
    if (choice === 'hardware') {
      throw new ToolFailure(
        `no hardware H.264 encoder to use: ${chosen.reason ?? 'none found'}`,
        `pass --encoder auto or software; mycs doctor shows the encoders (${HW_VIDEO_ENV}=0 and the setting video_encoder turn hardware off)`,
      );
    }
    await encode(videoEncodeArgs('libx264', target));
    return chosen.reason === undefined
      ? { name: 'libx264' }
      : { name: 'libx264', fallback: chosen.reason };
  }
  try {
    await encode(videoEncodeArgs(chosen.name, target));
    return { name: chosen.name };
  } catch (error) {
    if (choice === 'hardware') throw error;
    const reason = error instanceof Error ? error.message : String(error);
    await encode(videoEncodeArgs('libx264', target));
    return { name: 'libx264', fallback: `the ${chosen.name} encode failed: ${reason}` };
  }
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
