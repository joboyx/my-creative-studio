import { z } from 'zod';
import { assetId } from './ids.js';

/*
 * The body schemas of the composed blocks that the page draws in their own way. This module
 * imports only zod and the id schemas, so the studio page can use it in the browser.
 *
 * The objects accept keys they do not name: a newer agent can add a field and an older CLI or
 * page still takes the block. A block type with no body schema here keeps any body; the page
 * shows it as a plain card.
 */

const text = z.string().min(1);

/**
 * The body of a `brief` block: the brief as a form (W0), with the questions the agent asks the
 * user.
 */
export const briefBody = z.object({
  goal: text.describe('What the job is for, in one or two sentences.'),
  audience: text.optional(),
  platform: text.optional(),
  platforms: z
    .array(z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'must be a platform preset id, such as reels'))
    .optional()
    .describe(
      'The platform presets the user picked (deliver.platform ids, such as reels). With the deliverables of the plan approved at the storyboard gate, they make the promise that the page holds against what was delivered.',
    ),
  length: text.optional().describe('The length or length range, as the user said it.'),
  deadline: text.optional(),
  budget: text.optional().describe('The budget as the user said it; the run budget is separate.'),
  must_keep: text.optional().describe('What the work must keep or use.'),
  must_avoid: text.optional().describe('What the work must not use.'),
  rights: text.optional(),
  workflow: text.optional().describe('The workflow the agent picked, or "none".'),
  questions: z
    .array(
      z.object({
        text,
        options: z.array(text).optional(),
        answer: z.string().optional(),
      }),
    )
    .optional()
    .describe('The questions the agent asks the user about the brief.'),
});

/**
 * The body of a `concepts` block: 1 to 3 concept cards (W1).
 */
export const conceptsBody = z.object({
  concepts: z
    .array(
      z.object({
        id: text,
        title: text,
        pitch: text.describe('The idea of the concept, in a few sentences.'),
        frames: z.array(assetId).optional().describe('Mood board or style frame assets.'),
        cost_usd: z.number().nonnegative().optional().describe('The cost estimate.'),
        sound: text.optional().describe('The sound plan.'),
      }),
    )
    .min(1)
    .max(3),
});

/**
 * One row of a `storyboard` block: one part of the job, such as a clip of a source video, a scene
 * of a film, a picture or a section of a sound. A part that runs in time has `in_s` and `out_s`
 * in seconds; one that does not (a picture) has neither.
 */
export const storyboardRow = z
  .object({
    id: text,
    title: text,
    in_s: z.number().nonnegative().optional().describe('Start in seconds; needs out_s.'),
    out_s: z.number().nonnegative().optional().describe('End in seconds; greater than in_s.'),
    hook: text.optional().describe('What holds the viewer in the first seconds.'),
    why: text.optional().describe('Why this part is in the plan.'),
    deliverable: text
      .optional()
      .describe('The finished file the part belongs to: an id of deliverables.'),
    crop_x: z
      .number()
      .min(0)
      .max(1)
      .optional()
      .describe(
        'The horizontal centre of a vertical crop, as a fraction of the source width (0 left, 1 right).',
      ),
  })
  .refine((row) => (row.in_s === undefined) === (row.out_s === undefined), {
    message: 'give both in_s and out_s, or neither',
    path: ['out_s'],
  })
  .refine((row) => (rowLength(row) ?? 1) > 0, {
    message: 'out_s must be greater than in_s',
    path: ['out_s'],
  });

/**
 * The length of a storyboard row in seconds, or null for a row with no times.
 */
export function rowLength(row: { in_s?: number; out_s?: number }): number | null {
  return row.in_s === undefined || row.out_s === undefined ? null : row.out_s - row.in_s;
}

/**
 * One finished file a storyboard plans, when its rows are shots of it: a reel, a cut-down loop.
 */
export const plannedDeliverable = z.object({
  id: text.describe('The deliverable: the --deliverable of its versions and deliveries.'),
  title: text,
  length_s: z.number().positive().describe('The planned length in seconds.'),
});

/**
 * The body of a `storyboard` block: the parts of the job in story order (W2). The clips plan of
 * the clips workflow is a storyboard. A row may name the finished file it belongs to, which must
 * then be one of the `deliverables`.
 */
export const storyboardBody = z
  .object({
    rows: z.array(storyboardRow).min(1),
    deliverables: z
      .array(plannedDeliverable)
      .min(1)
      .optional()
      .describe(
        'The finished files the plan makes when its rows are shots of them (a reel and its cut-down loop). With the platforms of the brief, they make the promise that the page and the wrap hold against what was delivered. Leave it out when each row is a finished file of its own (a clip, a variant): each row is then a deliverable, with the row id as its id.',
      ),
  })
  .superRefine(({ rows, deliverables = [] }, context) => {
    const ids = deliverables.map((file) => file.id);
    rows.forEach(({ deliverable }, index) => {
      if (deliverable === undefined || ids.includes(deliverable)) return;
      context.addIssue({
        code: 'custom',
        path: ['rows', index, 'deliverable'],
        message: `"${deliverable}" is not in the deliverables of this plan (${ids.join(', ') || 'it has none'}): name one of them, or add it there`,
      });
    });
  });

/**
 * The body of a `card` block: free Markdown.
 */
export const cardBody = z.string().describe('Markdown text.');

/**
 * The body of an `html` block: a custom view as one HTML document. The page shows it in a
 * sandboxed frame.
 */
export const htmlBody = z.string().describe('One HTML document.');

/**
 * The body schema of each block type that has one, by block type.
 */
export const blockBodies = {
  brief: briefBody,
  concepts: conceptsBody,
  storyboard: storyboardBody,
  card: cardBody,
  html: htmlBody,
} as const;

/**
 * A block type that has a body schema.
 */
export type TypedBlock = keyof typeof blockBodies;

/**
 * The body of one typed block.
 */
export type BlockBodyOf<T extends TypedBlock> = z.infer<(typeof blockBodies)[T]>;

/**
 * The result of a body check: valid, or the problems as one line that names each bad field.
 */
export type BlockBodyCheck = { ok: true } | { ok: false; problems: string };

/**
 * Tells whether a block type has a body schema.
 */
export function isTypedBlock(block: string): block is TypedBlock {
  return Object.hasOwn(blockBodies, block);
}

/**
 * Checks the body of a composed block against the schema of its type. A block type with no body
 * schema accepts any body.
 */
export function checkBlockBody(block: string, body: unknown): BlockBodyCheck {
  if (!isTypedBlock(block)) return { ok: true };
  const parsed = blockBodies[block].safeParse(body);
  if (parsed.success) return { ok: true };
  return { ok: false, problems: z.prettifyError(parsed.error).replaceAll('\n', ' ') };
}
