import { z } from 'zod';
import { assetType } from './asset.js';
import { craftNoteId } from './craft.js';
import { checkKind } from './event.js';

/*
 * A dotted name: lowercase words of letters, digits and `-`, joined by dots. A capability is also
 * a folder name under `assets/`, so it can hold no slash and no `..`.
 */
const dottedName = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)*$/;

/*
 * The id of a requirement (src/core/doctor/requirements.ts), such as `ffmpeg` or `whisper-small`.
 */
const requirementId = z
  .string()
  .regex(/^[a-z][a-z0-9-]*$/, 'must be a requirement id, such as ffmpeg or whisper-small');

/**
 * The type of one tool input. `asset` takes an asset id (`as_...`); the asset becomes a parent of
 * the output. `boolean` is a flag with no value.
 */
export const toolInputType = z.enum(['string', 'number', 'boolean', 'asset']);

/**
 * One typed input of a tool. `mycs run <tool>` turns it into the option `--<name>` (with `_` as
 * `-`).
 */
export const toolInput = z
  .object({
    type: toolInputType,
    required: z.boolean().default(false),
    default: z.union([z.string(), z.number(), z.boolean()]).optional(),
    help: z.string().min(1),
  })
  .strict();

/**
 * One entry of the tool registry: a file `data/tools/<id>.json`. It says what the tool makes,
 * which inputs it takes and which checks it records, so the agent can plan a chain of tools.
 */
export const toolEntry = z
  .object({
    $schema: z.string().optional(),
    id: z
      .string()
      .regex(/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/, 'must be dotted words, such as video.cut'),
    capability: z
      .string()
      .regex(dottedName, 'must be lowercase dotted words, such as video.edit')
      .describe('What the tool does; its outputs go to assets/<capability>/.'),
    description: z.string().min(1),
    doing: z
      .string()
      .min(1)
      .describe(
        'What a run does, in plain words for the user, that read well before "for clip 03": Cutting the video. The studio page shows them while it runs.',
      ),
    inputs: z.record(
      z.string().regex(/^[a-z][a-z0-9_]*$/, 'must be lowercase letters, digits and _'),
      toolInput,
    ),
    output: assetType.describe('The media type of the one file a run makes.'),
    deterministic: z
      .boolean()
      .describe('True when a rerun with the same inputs makes the same file (an ffmpeg cut).'),
    checks: z
      .array(z.object({ name: z.string().min(1), kind: checkKind }).strict())
      .describe('The checks a run records on its output. One that did not run is not_run.'),
    cost_usd: z
      .literal(0)
      .describe('The fixed cost of a run: 0. A paid tool costs what its model costs.'),
    paid: z
      .boolean()
      .default(false)
      .describe(
        'True for a tool that calls a paid provider: the model (--model) comes from data/models.json with its cost model; each run is announced, reserved, then settled.',
      ),
    generative: z
      .boolean()
      .default(false)
      .describe(
        'True when a generative model makes the content of the output (every paid generation, a local upscaler that invents detail): its asset is recorded ai_made, whatever its parents. A model that only selects or splits what its input holds (a cutout, stems, a transcript) is not generative; its output inherits ai_made from its parents.',
      ),
    requires: z
      .array(requirementId)
      .describe(
        'The programs, model caches and package caches the tool does not run without, by their id in src/core/doctor/requirements.ts (ffmpeg, uv, blender, whisper-small, …). mycs doctor, mycs tools and mycs workflow show read it to say what is ready on this machine.',
      ),
    optional: z
      .array(requirementId)
      .min(1)
      .optional()
      .describe(
        'The requirements the tool runs without, with less (no C2PA label, a check that stays not_run).',
      ),
    example: z.string().min(1).describe('One example command, shown in the tool help.'),
    craft: z
      .array(craftNoteId)
      .min(1)
      .optional()
      .describe(
        'The craft notes to read before the tool is used (mycs craft show <id>); a paid model names its engine note in data/models.json.',
      ),
  })
  .strict();

/**
 * A tool registry entry.
 */
export type ToolEntry = z.infer<typeof toolEntry>;

/**
 * One typed tool input.
 */
export type ToolInput = z.infer<typeof toolInput>;
