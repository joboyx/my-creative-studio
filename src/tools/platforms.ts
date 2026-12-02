import { z } from 'zod';
import type { LoadedSettings } from '../core/settings/schema.js';
import platforms from '../../data/platforms.json' with { type: 'json' };
import { withOverrides } from './profile.js';

/**
 * One platform upload preset (`data/platforms.json`): the frame size, the frame rate and
 * duration caps, the codecs, the bit rate caps in kbit/s, the audio sample rate, and the
 * loudness target (LUFS, with its tolerance in LU) and true-peak ceiling (dBTP).
 */
const presetSchema = z.strictObject({
  label: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  fps_max: z.number().positive(),
  duration_max_s: z.number().positive(),
  video_codec: z.literal('h264'),
  video_bitrate_max_kbps: z.number().positive(),
  audio_codec: z.literal('aac'),
  audio_sample_rate: z.number().int().positive(),
  audio_bitrate_max_kbps: z.number().positive(),
  loudness_lufs: z.number(),
  loudness_tolerance_lu: z.number().nonnegative(),
  true_peak_max_dbtp: z.number(),
});

/**
 * A platform upload preset.
 */
export type PlatformPreset = z.infer<typeof presetSchema>;

const presetFile = z.strictObject({
  description: z.string().min(1),
  platforms: z.record(z.string().regex(/^[a-z0-9][a-z0-9-]*$/), presetSchema),
});

/**
 * The names of the platform presets (`reels`, `shorts`, `tiktok`).
 */
export function platformNames(): string[] {
  return Object.keys(presetFile.parse(platforms).platforms);
}

/**
 * The preset of one platform with the overrides of the settings applied: a `checks` entry
 * `"platform.<name>.<field>": <number>` replaces a number of the preset, such as
 * `"platform.reels.loudness_lufs": -16`. Returns undefined for a name with no preset; throws a
 * ToolFailure for an override that names no number of the preset.
 */
export function platformPreset(name: string, settings: LoadedSettings): PlatformPreset | undefined {
  const shipped = presetFile.parse(platforms).platforms[name];
  if (shipped === undefined) return undefined;
  return presetSchema.parse(withOverrides(settings, `platform.${name}`, shipped));
}
