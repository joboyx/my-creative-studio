import { z } from 'zod';
import type { LoadedSettings } from '../core/settings/schema.js';
import { ToolFailure } from '../core/tools/contract.js';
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

/**
 * The preset fields that must be the same for one file to serve several platforms.
 */
const SAME_FIELDS = [
  'width',
  'height',
  'video_codec',
  'audio_codec',
  'audio_sample_rate',
  'loudness_lufs',
] as const;

/**
 * The preset fields that are caps: a file for several platforms keeps under the lowest.
 */
const CAP_FIELDS = [
  'fps_max',
  'duration_max_s',
  'video_bitrate_max_kbps',
  'audio_bitrate_max_kbps',
  'loudness_tolerance_lu',
  'true_peak_max_dbtp',
] as const;

/**
 * The one spec a file must meet to serve every platform of `names` (with the overrides of the
 * settings): the frame size, codecs, sample rate and loudness target they share, and the lowest of
 * each cap. Throws a ToolFailure for a name with no preset, and for platforms whose specs conflict
 * (another size or loudness target), which need a file each.
 */
export function sharedPreset(names: readonly string[], settings: LoadedSettings): PlatformPreset {
  const presets = names.map((name) => {
    const preset = platformPreset(name, settings);
    if (preset === undefined) {
      throw new ToolFailure(
        `--platform ${name} is not a platform preset`,
        `use --platform ${platformNames().join('|')}, or several joined with commas`,
      );
    }
    return { name, preset };
  });
  const [first, ...rest] = presets;
  if (first === undefined) {
    throw new ToolFailure(
      '--platform names no preset',
      `use --platform ${platformNames().join('|')}`,
    );
  }
  for (const field of SAME_FIELDS) {
    const other = rest.find(({ preset }) => preset[field] !== first.preset[field]);
    if (other !== undefined) {
      throw new ToolFailure(
        `${first.name} and ${other.name} need another ${field} (${first.preset[field]} and ${other.preset[field]}), so one file cannot serve both`,
        `deliver a file for each: one deliver.platform run per --platform`,
      );
    }
  }
  const caps = Object.fromEntries(
    CAP_FIELDS.map((field) => [field, Math.min(...presets.map(({ preset }) => preset[field]))]),
  );
  return presetSchema.parse({
    ...first.preset,
    ...caps,
    label: presets.map(({ preset }) => preset.label).join(', '),
  });
}
