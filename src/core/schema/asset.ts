import { z } from 'zod';
import { FORMAT_VERSION } from './event.js';
import { assetId } from './ids.js';

/**
 * The media type of an asset.
 */
export const assetType = z.enum(['video', 'image', 'audio', 'text', 'model3d', 'other']);

/**
 * The media type of an asset.
 */
export type AssetType = z.infer<typeof assetType>;

/**
 * One line of `assets.jsonl`: how one file was made or taken in. The record is written once and
 * never changed; the status and the checks of an asset come from events.
 */
export const assetRecord = z.object({
  v: z.literal(FORMAT_VERSION),
  id: assetId,
  path: z.string().min(1),
  type: assetType,
  hash: z.string().regex(/^sha256:[0-9a-f]{64}$/, 'must be sha256: and 64 lowercase hex digits'),
  parents: z.array(assetId),
  made: z.object({
    tool: z.string().min(1),
    provider: z.string().optional(),
    model: z.string().optional(),
    prompt: z.string().optional(),
    settings: z.record(z.string(), z.unknown()).optional(),
    seed: z.number().int().optional(),
    deterministic: z.boolean(),
    // The paid call (`spend.reserve`) that made the file, so its cost links to the spend log.
    call: z.string().min(1).optional(),
  }),
  cost_usd: z.number().nonnegative(),
  rights: z.object({
    source: z.string().nullable(),
    licence: z.string(),
    ai_made: z.boolean(),
    people: z.array(z.string()),
    // The creator the archive names, for a file fetched from a stock or archive source.
    author: z.string().min(1).optional(),
    // The credit line the licence asks for, as the delivery rights log prints it.
    attribution: z.string().min(1).optional(),
  }),
});

/**
 * An asset record.
 */
export type AssetRecord = z.infer<typeof assetRecord>;
