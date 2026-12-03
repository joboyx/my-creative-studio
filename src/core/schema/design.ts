import { z } from 'zod';
import { assetId } from './ids.js';

/**
 * A colour: `#rrggbb`, or `#rrggbbaa` with an alpha.
 */
const colour = z
  .string()
  .regex(/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, 'must be #rrggbb or #rrggbbaa');

/**
 * A box on the canvas in pixels: left, top, width and height.
 */
const box = z.strictObject({
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
});

const opacity = z.number().min(0).max(1).default(1);

/**
 * A picture layer: an image asset placed in a box, cut to fill it (`cover`, around `focus`) or
 * shown whole (`contain`), with rounded corners.
 */
const imageLayer = z.strictObject({
  type: z.literal('image'),
  image: assetId.describe('The image asset to place (as_...); it becomes a parent of the design.'),
  box,
  fit: z.enum(['cover', 'contain']).default('cover'),
  focus: z
    .tuple([z.number().min(0).max(1), z.number().min(0).max(1)])
    .default([0.5, 0.5])
    .describe(
      'The point of the image, as x,y fractions, that a cover fit keeps in the box centre.',
    ),
  radius: z.number().nonnegative().default(0),
  opacity,
});

/**
 * A shape layer: a rectangle or an ellipse, filled with a colour or a linear gradient (a scrim
 * behind text).
 */
const shapeLayer = z.strictObject({
  type: z.literal('shape'),
  shape: z.enum(['rect', 'ellipse']).default('rect'),
  box,
  fill: colour.optional(),
  gradient: z
    .strictObject({
      from: colour,
      to: colour,
      angle: z.number().default(90).describe('Degrees: 0 runs left to right, 90 top to bottom.'),
    })
    .optional(),
  radius: z.number().nonnegative().default(0),
  opacity,
});

/**
 * A text layer: the text wrapped into its box in IBM Plex Sans, at `size` pixels or smaller down
 * to `min_size` until it fits `max_lines` and the box (auto-fit). `{slide}` and `{slides}` in the
 * text become the slide number and count.
 */
const textLayer = z.strictObject({
  type: z.literal('text'),
  text: z.string().min(1).describe('The text; a line break starts a new line.'),
  box,
  size: z.number().positive().describe('The font size in pixels.'),
  min_size: z
    .number()
    .positive()
    .optional()
    .describe('The smallest size auto-fit may use; with none, the text is not shrunk.'),
  weight: z.union([z.literal(400), z.literal(700)]).default(700),
  colour: colour.default('#ffffff'),
  align: z.enum(['left', 'center', 'right']).default('left'),
  valign: z.enum(['top', 'middle', 'bottom']).default('top'),
  line_height: z.number().positive().default(1.1),
  max_lines: z.number().int().positive().default(3),
  uppercase: z.boolean().default(false),
  letter_spacing: z.number().default(0).describe('In em: 0.02 opens the type up a little.'),
  stroke: z.strictObject({ colour, width: z.number().positive() }).optional(),
  background: z
    .strictObject({
      colour,
      padding: z.number().nonnegative().default(12),
      radius: z.number().nonnegative().default(8),
    })
    .optional()
    .describe('A box behind each line, for text over a busy picture.'),
  name: z.string().min(1).optional().describe('A name for the layer in check evidence.'),
});

/**
 * One layer of a design, drawn in order: later layers cover earlier ones.
 */
export const designLayer = z.discriminatedUnion('type', [imageLayer, shapeLayer, textLayer]);

/**
 * One design layer, after defaults.
 */
export type DesignLayer = z.infer<typeof designLayer>;

/**
 * A text layer, after defaults.
 */
export type TextLayer = z.infer<typeof textLayer>;

/**
 * A design layer as written (defaults not yet applied).
 */
export type DesignLayerInput = z.input<typeof designLayer>;

/**
 * The layout spec `mycs run design.render --spec <file>` draws: the canvas (a named size such as
 * `youtube.thumbnail`, or `WxH`), its background colour, its layers, and for a carousel one
 * entry per slide whose layers are drawn over the shared ones.
 */
export const designSpec = z.strictObject({
  $schema: z.string().optional(),
  size: z
    .string()
    .min(1)
    .describe('A named size (mycs: data/image-sets.json) or <width>x<height>.'),
  safe: z
    .strictObject({
      top: z.number().nonnegative(),
      right: z.number().nonnegative(),
      bottom: z.number().nonnegative(),
      left: z.number().nonnegative(),
    })
    .optional()
    .describe('Safe insets in pixels; replaces those of the named size.'),
  background: colour.default('#000000'),
  layers: z.array(designLayer).default([]),
  slides: z
    .array(z.strictObject({ layers: z.array(designLayer) }))
    .min(1)
    .optional()
    .describe('Carousel slides: --slide <n> draws the shared layers, then the layers of slide n.'),
  overlay: z
    .array(designLayer)
    .default([])
    .describe(
      'Layers drawn last, over every slide: a slide counter ({slide}/{slides}), a logo, a swipe cue.',
    ),
});

/**
 * A design spec, after defaults.
 */
export type DesignSpec = z.infer<typeof designSpec>;
