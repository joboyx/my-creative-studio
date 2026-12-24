import { isAbsolute } from 'node:path';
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
 * The minutes with nothing new after which the studio page says so, when no settings file sets
 * `quiet_minutes`.
 */
export const DEFAULT_QUIET_MINUTES = 15;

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
  c2pa_signing: z
    .strictObject({
      sign_cert: z
        .string()
        .refine(isAbsolute, 'an absolute path')
        .describe('The absolute path of your signing certificate chain (PEM).'),
      private_key: z
        .string()
        .refine(isAbsolute, 'an absolute path')
        .describe('The absolute path of the private key of that certificate (PEM).'),
      alg: z
        .enum(['es256', 'es384', 'es512', 'ps256', 'ps384', 'ps512', 'ed25519'])
        .optional()
        .describe('The signing algorithm of the key; c2patool uses es256 when it is not set.'),
      ta_url: z
        .string()
        .regex(/^https?:\/\/[^\s/]+/, 'must be an http or https address')
        .optional()
        .describe('The URL of an RFC 3161 time-stamp authority, for a signing time.'),
    })
    .optional()
    .describe(
      'Your own certificate for the C2PA labels of delivered files, as file paths (the studio reads the files only when it signs and never logs their content). Without it c2patool signs with its built-in test certificate, which C2PA validators report as untrusted. Read from the home settings only.',
    ),
  video_encoder: z
    .enum(['auto', 'software'])
    .optional()
    .describe(
      'auto (the default): every video encode uses the hardware H.264 encoder of this machine when its test encode works, else libx264, and decodes with the hardware decoder when its test decode works; software: always libx264 and software decode.',
    ),
  intermediates: z
    .enum(['prores', 'h264'])
    .optional()
    .describe(
      'h264 (the default, fastest): a step whose output only feeds a later step (cut, captions, reframe, zoom, assemble) writes H.264 at CRF 18 quality on the hardware encoder; prores: those steps write ProRes 422 with an H.264 preview for the page, so a clip is lossy-encoded once, at delivery (slower, about 20 times the disk).',
    ),
  keep_intermediates: z
    .boolean()
    .optional()
    .describe(
      'false (the default): mycs end removes the ProRes intermediate files of the run and keeps their H.264 previews; true: keep them.',
    ),
  jobs: z
    .number()
    .int()
    .positive()
    .optional()
    .describe(
      'The most encodes and renders mycs batch runs side by side; the machine limit (measured by mycs bench) applies when it is lower.',
    ),
  quiet_minutes: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe(
      'The minutes with nothing new in a run that goes on after which the studio page says for how long it is quiet: 15 when not set; 0 never says it.',
    ),
  serve_host: z
    .union([z.string().regex(z.regexes.ipv4), z.string().regex(z.regexes.ipv6)])
    .optional()
    .describe(
      'The address mycs serve listens on when --host is not given: 127.0.0.1 (this machine only) when not set, or the address of this machine on a private network, so a phone on it can open the page. The page has no login: everyone who can reach the address can see and steer the run. Read from the home settings only.',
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
