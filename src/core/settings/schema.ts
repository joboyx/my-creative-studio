import { z } from 'zod';
import { GATES } from '../rules/gates.js';
import { EVENT_TYPES, gateMode, gatePreset } from '../schema/event.js';

/**
 * The hook timeout in seconds when no settings file sets `hook_timeout_s`.
 */
export const DEFAULT_HOOK_TIMEOUT_S = 10;

/**
 * The hook key that matches every event type.
 */
export const ALL_EVENTS = '*';

const usd = z.number().nonnegative();

/**
 * The share targets a snapshot can go to.
 */
export const shareTarget = z.enum(['s3', 'dir', 'command', 'tunnel']);

/**
 * One `settings.json` file. Every field is optional, because a file sets only what it changes.
 * An unknown key is an error, so a typo does not pass silently; only `share` takes free fields,
 * which belong to its target.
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
  spend_caps: z.record(z.string().min(1), usd).optional(),
  keys_command: z.string().min(1).optional(),
  reviewer_command: z.string().min(1).optional(),
  checks: z.record(z.string().min(1), z.union([z.number(), z.string()])).optional(),
  share: z.looseObject({ target: shareTarget.optional() }).optional(),
  hooks: z.partialRecord(z.enum([...EVENT_TYPES, ALL_EVENTS]), z.string().min(1)).optional(),
  hook_timeout_s: z.number().positive().optional(),
});

/**
 * The content of one settings file, or of several merged.
 */
export type Settings = z.infer<typeof settingsSchema>;

/**
 * The settings after all layers are merged: the hook timeout always has a value.
 */
export type LoadedSettings = Settings & { hook_timeout_s: number };
