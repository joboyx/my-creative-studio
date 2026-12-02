import { z } from 'zod';
import type { LoadedSettings } from '../core/settings/schema.js';
import { ToolFailure } from '../core/tools/contract.js';
import social9x16 from '../../data/checks/social-9x16.json' with { type: 'json' };

/**
 * The thresholds of a check profile. Sizes are in pixels, times in seconds, levels in dB, LUFS
 * or dBTP, and the safe-zone margins are fractions of the frame height (top, bottom) or width
 * (left, right). A black band at an edge of the frame (a pixel level under
 * `black_pixel_threshold` in every sampled frame) is at most `bar_max_fraction` of the frame
 * height (top, bottom) or width (left, right). A caption line holds at most `caption_max_chars` characters and stays on screen
 * at least `caption_min_s` seconds.
 */
const thresholds = z.strictObject({
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  fps_min: z.number().positive(),
  fps_max: z.number().positive(),
  duration_max_s: z.number().positive(),
  loudness_lufs: z.number(),
  loudness_tolerance_lu: z.number().nonnegative(),
  true_peak_max_dbtp: z.number(),
  black_min_s: z.number().positive(),
  black_pixel_threshold: z.number().min(0).max(1),
  bar_max_fraction: z.number().min(0).max(1),
  freeze_min_s: z.number().positive(),
  freeze_noise_db: z.number(),
  silence_min_s: z.number().positive(),
  silence_noise_db: z.number(),
  safe_top: z.number().min(0).max(1),
  safe_bottom: z.number().min(0).max(1),
  safe_left: z.number().min(0).max(1),
  safe_right: z.number().min(0).max(1),
  caption_max_chars: z.number().int().positive(),
  caption_min_s: z.number().positive(),
});

/**
 * The thresholds of a check profile, after the settings overrides.
 */
export type Thresholds = z.infer<typeof thresholds>;

/**
 * A check profile file in `data/checks/`.
 */
const profile = z.strictObject({
  id: z.string().min(1),
  description: z.string().min(1),
  thresholds,
});

/**
 * The id of the profile the clip tools check against.
 */
export const SOCIAL_9X16 = 'social-9x16';

/**
 * Returns the thresholds of the `social-9x16` profile (`data/checks/social-9x16.json`) with the
 * overrides of the settings applied: a `checks` entry `"social-9x16.<threshold>": <number>`
 * replaces that threshold. Throws a ToolFailure for an override that names no threshold of the
 * profile or is not a number, so a typo does not pass silently.
 */
export function socialThresholds(settings: LoadedSettings): Thresholds {
  const shipped = profile.parse(social9x16).thresholds;
  return thresholds.parse(withOverrides(settings, SOCIAL_9X16, shipped));
}

/**
 * Returns the numeric values of `shipped` with the `checks` overrides of the settings applied: an
 * entry `"<name>.<key>": <number>` replaces the number at `key`. Throws a ToolFailure for an
 * override that names no number of `shipped` or is not a number, so a typo does not pass
 * silently.
 */
export function withOverrides<T extends Record<string, unknown>>(
  settings: LoadedSettings,
  name: string,
  shipped: T,
): T {
  const merged: Record<string, unknown> = { ...shipped };
  const prefix = `${name}.`;
  const numbers = Object.keys(shipped).filter((key) => typeof shipped[key] === 'number');
  for (const [key, value] of Object.entries(settings.checks ?? {})) {
    if (!key.startsWith(prefix)) continue;
    const field = key.slice(prefix.length);
    if (!numbers.includes(field) || typeof value !== 'number') {
      throw new ToolFailure(
        `the checks setting "${key}" is not a number for a threshold of ${name}`,
        `use a number for one of: ${numbers.map((threshold) => prefix + threshold).join(', ')}`,
      );
    }
    merged[field] = value;
  }
  return merged as T;
}
