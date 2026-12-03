import { z } from 'zod';

/**
 * The kinds of craft notes and the folder of each under `craft/`: N1 engine notes, N2 technique
 * notes, N3 craft principles, N4 stage guides, N5 the taste profile and N6 learned gotchas. The
 * studio ships N1 to N4; N5 and N6 live only in the studio home and the project.
 */
export const CRAFT_KINDS = {
  engine: 'engines',
  technique: 'techniques',
  principle: 'principles',
  stage: 'stages',
  taste: 'taste',
  gotcha: 'gotchas',
} as const;

/**
 * A kind of craft note.
 */
export type CraftKind = keyof typeof CRAFT_KINDS;

/**
 * The kinds the studio ships.
 */
export const SHIPPED_KINDS: readonly CraftKind[] = ['engine', 'technique', 'principle', 'stage'];

const kinds = Object.keys(CRAFT_KINDS) as [CraftKind, ...CraftKind[]];

/**
 * A note id: its path under a `craft/` folder without `.md`, in lowercase words, such as
 * `engines/seedance`.
 */
export const craftNoteId = z
  .string()
  .regex(
    /^[a-z0-9][a-z0-9.-]*(\/[a-z0-9][a-z0-9.-]*)*$/,
    'must be lowercase path words without .md, such as engines/seedance',
  );

/**
 * Where a fact of a note comes from: a web address, a file of OpenMontage
 * (`OpenMontage skills/creative/sound-design.md`), or a file of this repo (`mycs data/models.json`).
 */
export const craftSource = z
  .string()
  .regex(
    /^(https?:\/\/\S+|OpenMontage \S+|mycs \S+)$/,
    'must be a URL, "OpenMontage <path>" or "mycs <path>"',
  );

/**
 * How a note in the studio home or the project joins the note with the same id in the layers
 * before it: `append` adds its text under a heading (the default), `replace` takes the place of
 * the text and the facts before it.
 */
export const craftMerge = z.enum(['append', 'replace']);

/**
 * The header of a note that ships with the studio (`craft/<kind folder>/<name>.md`).
 */
export const shippedCraftHeader = z
  .strictObject({
    id: craftNoteId,
    kind: z.enum(kinds),
    title: z.string().min(1),
    verified: z.iso.date().describe('The day the note was last checked against its sources.'),
    sources: z.array(craftSource).min(1),
    models: z
      .array(z.string().min(1))
      .min(1)
      .optional()
      .describe('Engine notes only: the ids of data/models.json that the note covers.'),
  })
  .refine((header) => (header.kind === 'engine') === (header.models !== undefined), {
    message: 'an engine note lists its models; another kind lists none',
    path: ['models'],
  });

/**
 * The header of a shipped note.
 */
export type ShippedCraftHeader = z.infer<typeof shippedCraftHeader>;

/**
 * The header of a note in the studio home or the project. Every key is optional: the id and the
 * kind come from the path when they are left out.
 */
export const layerCraftHeader = z.strictObject({
  id: craftNoteId.optional(),
  kind: z.enum(kinds).optional(),
  title: z.string().min(1).optional(),
  verified: z.iso.date().optional(),
  sources: z.array(z.string().min(1)).optional(),
  models: z.array(z.string().min(1)).optional(),
  merge: craftMerge.optional(),
});

/**
 * The header of a note in the studio home or the project.
 */
export type LayerCraftHeader = z.infer<typeof layerCraftHeader>;
