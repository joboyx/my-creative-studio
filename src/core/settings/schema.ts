import { z } from 'zod';
import { GATES } from '../rules/gates.js';
import { UPLOAD_PLATFORMS } from '../rules/upload.js';
import { EVENT_TYPES, gateMode, gatePreset } from '../schema/event.js';
import { shareSettings } from '../share/settings.js';

/**
 * The hook timeout in seconds when no settings file sets `hook_timeout_s`.
 */
export const DEFAULT_HOOK_TIMEOUT_S = 10;

/**
 * The hook key that matches every event type.
 */
export const ALL_EVENTS = '*';

const usd = z.number().nonnegative();

export { shareTarget } from '../share/settings.js';

/**
 * One `settings.json` file. Every field is optional, because a file sets only what it changes.
 * An unknown key is an error, so a typo does not pass silently.
 */
export const settingsSchema = z.strictObject({
  $schema: z.string().optional(),
  gates: z
    .strictObject({
      preset: gatePreset.optional(),
      // Only the known gates: a typo in a gate name is an error, not a setting that never applies.
      overrides: z.partialRecord(z.enum(GATES), gateMode).optional(),
    })
    .optional(),
  budget_usd: usd.optional(),
  spend_caps: z
    .record(z.string().min(1), usd)
    .optional()
    .describe(
      'The most each provider may spend in one run, in US dollars, by provider name; each run starts again at 0.',
    ),
  keys_command: z.string().min(1).optional(),
  reviewer_command: z.string().min(1).optional(),
  checks: z.record(z.string().min(1), z.union([z.number(), z.string()])).optional(),
  share: shareSettings.optional(),
  hooks: z.partialRecord(z.enum([...EVENT_TYPES, ALL_EVENTS]), z.string().min(1)).optional(),
  hook_timeout_s: z.number().positive().optional(),
  upload: z
    .strictObject({
      platforms: z
        .array(z.enum(UPLOAD_PLATFORMS))
        .describe('The platforms mycs upload may post to; empty or missing turns the add-on off.'),
    })
    .optional()
    .describe(
      "The upload add-on: posting a delivered file to a platform in the user's name, each upload with the user's go (--by user). Read from the home settings only.",
    ),
  video_encoder: z
    .enum(['auto', 'software'])
    .optional()
    .describe(
      'auto (the default): every video encode uses the hardware H.264 encoder of this machine when its test encode works, else libx264; software: always libx264.',
    ),
});

/**
 * The content of one settings file, or of several merged.
 */
export type Settings = z.infer<typeof settingsSchema>;

/**
 * The settings after all layers are merged: the hook timeout always has a value.
 */
export type LoadedSettings = Settings & { hook_timeout_s: number };
