import { z } from 'zod';
import platforms from '../../data/platforms.json' with { type: 'json' };

/**
 * One platform upload preset (`data/platforms.json`): the frame size, the frame rate and
 * duration caps, the codecs, the bit rate caps in kbit/s, the audio sample rate, and the
 * loudness target (LUFS, with its tolerance in LU) and true-peak ceiling (dBTP).
 */
const platformPreset = z.strictObject({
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
export type PlatformPreset = z.infer<typeof platformPreset>;

const presetFile = z.strictObject({
  description: z.string().min(1),
  platforms: z.record(z.string().regex(/^[a-z0-9][a-z0-9-]*$/), platformPreset),
});

/**
 * The platform presets by name (`reels`, `shorts`, `tiktok`), checked against their schema.
 */
export function platformPresets(): Record<string, PlatformPreset> {
  return presetFile.parse(platforms).platforms;
}
