import { z } from 'zod';
import { craftNoteId } from './craft.js';

/**
 * The providers the studio has an adapter for. A model entry names one of them.
 */
export const PROVIDERS = ['fal', 'replicate', 'openai', 'elevenlabs', 'google'] as const;

/**
 * A provider with an adapter.
 */
export type Provider = (typeof PROVIDERS)[number];

/**
 * The capabilities a paid model serves. Each is also a tool id (`mycs run image.generate`).
 */
export const PAID_CAPABILITIES = [
  'image.generate',
  'image.edit',
  'video.generate',
  'speech.generate',
  'music.generate',
  'sfx.generate',
  'speech.design',
  'speech.dub',
  'avatar.generate',
  'video.lipsync',
] as const;

/**
 * The paid capabilities whose output is audio: their checks decode sound, not a picture.
 */
export const AUDIO_CAPABILITIES: ReadonlySet<string> = new Set([
  'speech.generate',
  'music.generate',
  'sfx.generate',
  'speech.design',
  'speech.dub',
]);

/**
 * A capability a paid model serves.
 */
export type PaidCapability = (typeof PAID_CAPABILITIES)[number];

/**
 * The tool inputs a model can take. The tool turns each into a field of the provider request
 * (`param`, else the same name). `image` is an image asset, sent as a data URI; a model that
 * requires it is an image-to-video or an image edit model. `mask` is an image asset too: the area
 * an inpaint model fills (white), the size of `image`. `audio` and `video` are assets too, which
 * the adapter uploads to the provider's file storage (or sends as a data URI) and sends as a URL.
 * `source` is an audio or video asset that the provider takes as an uploaded file (a dub).
 * `language` is a language code, such as `es`.
 */
export const MODEL_INPUTS = [
  'prompt',
  'text',
  'image',
  'mask',
  'seconds',
  'aspect',
  'size',
  'quality',
  'resolution',
  'voice',
  'seed',
  'audio',
  'video',
  'source',
  'language',
] as const;

/**
 * The model inputs that take an asset: `image` and `mask` an image asset, `audio` an audio asset
 * (or a video asset with a sound track), `video` a video asset, `source` an audio or video asset.
 */
export const ASSET_INPUTS = ['image', 'mask', 'audio', 'video', 'source'] as const;

/**
 * A model input that takes an asset.
 */
export type AssetInputName = (typeof ASSET_INPUTS)[number];

/**
 * One tool input a model takes.
 */
export type ModelInputName = (typeof MODEL_INPUTS)[number];

const scalar = z.union([z.string(), z.number()]);

/**
 * How one tool input maps to the provider request, and which values the model takes.
 */
export const modelInput = z.strictObject({
  param: z.string().min(1).optional().describe('The provider field; defaults to the input name.'),
  required: z.boolean().optional(),
  values: z.array(scalar).min(1).optional().describe('The only values the model takes.'),
  min: z.number().optional(),
  max: z.number().optional(),
  default: scalar.optional().describe('The value sent when the tool run gives none.'),
  scale: z
    .number()
    .positive()
    .optional()
    .describe(
      'The factor a number is sent times, for a provider field in other units (1000 sends seconds as milliseconds).',
    ),
});

const usd = z.number().nonnegative();
const source = z.url().describe('The provider page the price was read from.');

/*
 * A price: one amount, or a table by the values of the inputs in `by`, keyed by those values
 * joined with a space (`"low 1024x1024"`).
 */
const price = z.union([usd, z.record(z.string(), usd)]);
const by = z.array(z.enum(MODEL_INPUTS)).min(1).optional();

/**
 * The cost model of a model: what one call costs, per output image, per megapixel of the output,
 * per second of output video, or per 1000 characters of text.
 */
export const costModel = z.discriminatedUnion('per', [
  z.strictObject({
    per: z.literal('image'),
    usd: price,
    by,
    tokens: z
      .strictObject({ text_input: usd, image_input: usd, image_output: usd })
      .optional()
      .describe(
        'Token prices in US dollars per 1M tokens, for a provider that bills tokens. The estimate adds the prompt at one token per UTF-8 byte (a token holds at least one byte) plus `request_tokens`; the settlement prices the tokens the provider reports.',
      ),
    request_tokens: z
      .number()
      .int()
      .nonnegative()
      .optional()
      .describe(
        'A margin of text input tokens per request, on top of the prompt, that the estimate prices at the text input price: the provider can bill tokens of its own for each request.',
      ),
    source,
    note: z.string().optional(),
  }),
  z.strictObject({
    per: z.literal('megapixel'),
    usd,
    by: z.enum(MODEL_INPUTS).describe('The input that sets the image size.'),
    pixels: z
      .record(z.string(), z.number().int().positive())
      .describe('The pixel count of each value of the size input.'),
    source,
    note: z.string().optional(),
  }),
  z.strictObject({
    per: z.literal('second'),
    usd: price,
    by,
    fixed_s: z
      .number()
      .positive()
      .optional()
      .describe('The output length of a model with no seconds input.'),
    extra_s: z
      .number()
      .nonnegative()
      .optional()
      .describe('How much longer than asked the output can run; the reservation adds it.'),
    length_of: z
      .array(z.enum(ASSET_INPUTS))
      .min(1)
      .optional()
      .describe(
        'For a model whose output runs as long as an input asset (a talking head as long as its audio): the inputs whose length sets the output length. The estimate measures them and takes the longest.',
      ),
    min_usd: usd
      .optional()
      .describe('The least one call costs, for a model with a flat price up to some length.'),
    source,
    note: z.string().optional(),
  }),
  z.strictObject({
    per: z.literal('input-megapixel'),
    usd,
    source,
    note: z
      .string()
      .optional()
      .describe(
        'Priced per megapixel of the input image (the output has its size), rounded up to a whole megapixel.',
      ),
  }),
  z.strictObject({
    per: z.literal('1k-characters'),
    usd,
    block: z
      .number()
      .int()
      .positive()
      .optional()
      .describe('Characters are billed per started block of this many (1000: 1 to 1000 cost one).'),
    source,
    note: z.string().optional(),
  }),
  z.strictObject({
    per: z.literal('run-second'),
    usd: usd.describe('The price of one second of the provider hardware the job runs on.'),
    max_s: z
      .number()
      .positive()
      .describe(
        'The longest run the reservation allows for, in seconds; the settlement prices the run time the provider reports.',
      ),
    source,
    note: z.string().optional(),
  }),
  z.strictObject({
    per: z.literal('input-minute'),
    usd: usd.describe('The price of one started minute of the input media (`source`).'),
    source,
    note: z.string().optional(),
  }),
]);

/**
 * The tokens a provider reports it billed for one call: text and image input, image output.
 */
export interface TokenUsage {
  /**
   * Text input tokens (the prompt).
   */
  text_input: number;
  /**
   * Image input tokens (an input image).
   */
  image_input: number;
  /**
   * Image output tokens (the made image).
   */
  image_output: number;
}

/**
 * A cost model.
 */
export type CostModel = z.infer<typeof costModel>;

/**
 * One paid model: the provider and its model id, the capability, the inputs it takes, the fixed
 * request fields, the output file type, its cost model with the price source, and the date the
 * entry was checked against the provider's pages.
 */
export const modelEntry = z.strictObject({
  $schema: z.string().optional(),
  id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9.-]*$/, 'must be lowercase letters, digits, dots and -')
    .describe('The id that mycs run <capability> --model takes; unique in the list.'),
  provider: z.enum(PROVIDERS),
  model: z.string().min(1).describe("The provider's own id of the model or endpoint."),
  capability: z.enum(PAID_CAPABILITIES),
  description: z.string().min(1),
  inputs: z.partialRecord(z.enum(MODEL_INPUTS), modelInput),
  fixed: z
    .record(z.string(), z.unknown())
    .optional()
    .describe('Request fields always sent, such as num_images: 1.'),
  limits: z
    .strictObject({ max_chars: z.number().int().positive().optional() })
    .optional()
    .describe('max_chars: the longest prompt or text the model takes.'),
  output: z
    .strictObject({ ext: z.enum(['png', 'jpg', 'webp', 'mp4', 'mp3', 'wav']) })
    .describe('The file type of the output, used when the provider response does not name one.'),
  cost: costModel,
  checked: z.iso.date().describe('The day the entry was checked against the provider pages.'),
  craft: craftNoteId
    .optional()
    .describe(
      'The engine note to read before a call (mycs craft show <id>), such as engines/seedance.',
    ),
});

/**
 * A paid model entry.
 */
export type ModelEntry = z.infer<typeof modelEntry>;

/**
 * The shipped model list, `data/models.json`.
 */
export const modelFile = z.strictObject({
  $schema: z.string().optional(),
  description: z.string().min(1),
  models: z.array(modelEntry),
});

/**
 * The resolved inputs of one call: each input the model takes, with its default when the run gave
 * none.
 */
export type ModelSettings = Partial<Record<ModelInputName, string | number>>;

/**
 * Returns the problems of one model entry that its schema cannot express: an input of the cost
 * model that the entry does not take or has no `values` for, a price table without a row for a
 * combination of those values, a size value with no pixel count, or a per-second cost with no
 * length. An empty list means the entry is usable.
 */
export function modelEntryProblems(entry: ModelEntry): string[] {
  const { cost, inputs } = entry;
  const problems: string[] = [];
  const valuesOf = (name: ModelInputName): (string | number)[] | undefined => inputs[name]?.values;
  if (cost.per === 'megapixel') {
    const values = valuesOf(cost.by);
    if (values === undefined) problems.push(`cost.by "${cost.by}" needs an input with values`);
    for (const value of values ?? []) {
      if (cost.pixels[String(value)] === undefined) problems.push(`no pixels for ${value}`);
    }
  }
  if (cost.per === 'image' || cost.per === 'second') {
    if (typeof cost.usd !== 'number') {
      if (cost.by === undefined) problems.push('a price table needs cost.by');
      const lists = (cost.by ?? []).map((name) => valuesOf(name));
      if (lists.some((list) => list === undefined)) {
        problems.push('every cost.by input needs values');
      } else {
        for (const key of combinations(lists as (string | number)[][])) {
          if (cost.usd[key] === undefined) problems.push(`no price for "${key}"`);
        }
      }
    }
  }
  if (
    cost.per === 'second' &&
    cost.fixed_s === undefined &&
    cost.length_of === undefined &&
    inputs.seconds === undefined
  ) {
    problems.push('a per-second cost needs a seconds input, cost.fixed_s or cost.length_of');
  }
  if (cost.per === 'second') {
    for (const name of cost.length_of ?? []) {
      if (inputs[name] === undefined) problems.push(`cost.length_of "${name}" is not an input`);
    }
  }
  if (cost.per === 'input-megapixel' && inputs.image?.required !== true) {
    problems.push('an input-megapixel cost needs a required image input');
  }
  if (cost.per === 'input-minute' && inputs.source?.required !== true) {
    problems.push('an input-minute cost needs a required source input');
  }
  return problems;
}

function combinations(lists: readonly (string | number)[][]): string[] {
  return lists.reduce<string[]>(
    (keys, list) =>
      keys.flatMap((key) => list.map((value) => (key === '' ? '' : `${key} `) + value)),
    [''],
  );
}

/**
 * What a cost is for: a call before it runs (the worst case, which is reserved), or the made
 * output (what is settled).
 */
export interface CostBasis {
  /**
   * The length of the made video in seconds, measured from the file; a per-second cost reads it
   * when it is set, else the asked or fixed length.
   */
  measuredSeconds?: number;
  /**
   * True for the worst case: a per-second cost adds `extra_s`, the most the output can run over.
   */
  worstCase?: boolean;
  /**
   * The tokens the provider reports it billed; a cost with token prices is then priced from them
   * alone.
   */
  tokens?: TokenUsage;
  /**
   * The run time the provider reports it billed, in seconds; a `run-second` cost prices it, and
   * reserves `max_s` without it.
   */
  runSeconds?: number;
  /**
   * The length in seconds of the input media the cost is priced on, measured before the call:
   * the longest `length_of` input of a per-second cost, or the `source` of an `input-minute` cost.
   */
  inputSeconds?: number;
  /**
   * The pixel count of the input image, read from its file; an `input-megapixel` cost needs it.
   */
  inputPixels?: number;
}

/**
 * Computes the cost in US dollars of one call of a model with the resolved settings, from its
 * cost model. Megapixels round up to a whole megapixel; characters count Unicode code points.
 * Throws when a setting the cost model needs is missing (the settings are resolved first, so
 * this means a broken entry).
 */
export function estimateCost(
  entry: ModelEntry,
  settings: ModelSettings,
  basis: CostBasis = {},
): number {
  const { cost } = entry;
  const need = (name: ModelInputName): string | number => {
    const value = settings[name];
    if (value === undefined) throw new Error(`model ${entry.id}: the cost needs "${name}"`);
    return value;
  };
  const rate = (table: number | Record<string, number>, keys?: readonly ModelInputName[]) => {
    if (typeof table === 'number') return table;
    const key = (keys ?? []).map((name) => String(need(name))).join(' ');
    const value = table[key];
    if (value === undefined) throw new Error(`model ${entry.id}: no price for "${key}"`);
    return value;
  };
  switch (cost.per) {
    case 'image': {
      const { tokens } = cost;
      if (tokens === undefined) return round(rate(cost.usd, cost.by));
      const billed = basis.tokens;
      if (billed !== undefined) {
        return round(
          (billed.text_input * tokens.text_input +
            billed.image_input * tokens.image_input +
            billed.image_output * tokens.image_output) /
            1_000_000,
        );
      }
      // The image price, plus the prompt at its most tokens (one per UTF-8 byte) and the margin
      // of tokens the provider can add to each request.
      const prompt = String(settings.prompt ?? settings.text ?? '');
      const inputTokens = new TextEncoder().encode(prompt).length + (cost.request_tokens ?? 0);
      return round(rate(cost.usd, cost.by) + (inputTokens * tokens.text_input) / 1_000_000);
    }
    case 'megapixel': {
      const pixels = cost.pixels[String(need(cost.by))];
      if (pixels === undefined) throw new Error(`model ${entry.id}: no pixels for the size`);
      return round(Math.ceil(pixels / 1_000_000) * cost.usd);
    }
    case 'input-megapixel': {
      const pixels = basis.inputPixels;
      if (pixels === undefined) throw new Error(`model ${entry.id}: the cost needs the input size`);
      return round(Math.ceil(pixels / 1_000_000) * cost.usd);
    }
    case 'second': {
      const asked = cost.fixed_s ?? (cost.length_of === undefined ? Number(need('seconds')) : NaN);
      const planned = Number.isNaN(asked) ? basis.inputSeconds : asked;
      const seconds =
        basis.measuredSeconds ??
        (planned === undefined
          ? undefined
          : basis.worstCase === true
            ? planned + (cost.extra_s ?? 0)
            : planned);
      if (seconds === undefined) {
        throw new Error(`model ${entry.id}: the cost needs the length of its input`);
      }
      return round(Math.max(cost.min_usd ?? 0, seconds * rate(cost.usd, cost.by)));
    }
    case '1k-characters': {
      const text = String(settings.text ?? settings.prompt ?? '');
      const chars = [...text].length;
      const billed = cost.block === undefined ? chars : Math.ceil(chars / cost.block) * cost.block;
      return round((billed / 1000) * cost.usd);
    }
    case 'run-second': {
      const seconds = basis.worstCase === true ? cost.max_s : (basis.runSeconds ?? cost.max_s);
      return round(seconds * cost.usd);
    }
    case 'input-minute': {
      const seconds = basis.inputSeconds;
      if (seconds === undefined)
        throw new Error(`model ${entry.id}: the cost needs the input length`);
      return round(Math.max(1, Math.ceil(seconds / 60)) * cost.usd);
    }
  }
}

// Money to a millionth of a dollar, as `roundUsd` does.
function round(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}
