import { z } from 'zod';
import { ToolFailure } from '../../core/tools/contract.js';
import shipped from '../../../data/image-sets.json' with { type: 'json' };

const pixels = z.number().int().nonnegative();

/**
 * A box in pixels: its left and top edge, width and height.
 */
export const pixelBox = z.strictObject({
  x: z.number(),
  y: z.number(),
  width: z.number().nonnegative(),
  height: z.number().nonnegative(),
});

/**
 * A box in pixels.
 */
export type Box = z.infer<typeof pixelBox>;

/**
 * The safe insets of a canvas: how far from each edge text and the subject stay, in pixels.
 */
export const safeInsets = z.strictObject({
  top: pixels,
  right: pixels,
  bottom: pixels,
  left: pixels,
});

/**
 * The safe insets of a canvas.
 */
export type SafeInsets = z.infer<typeof safeInsets>;

/**
 * One named image size: the canvas, its safe insets, the boxes the platform draws over, and the
 * largest file the platform takes.
 */
const namedSize = z.strictObject({
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  safe: safeInsets,
  avoid: z.array(pixelBox.extend({ why: z.string().min(1) })).optional(),
  max_kb: z.number().int().positive().optional(),
  source: z.url().optional(),
});

/**
 * A named image size.
 */
export type NamedSize = z.infer<typeof namedSize>;

/**
 * The output file types `image.format` writes.
 */
export const IMAGE_FORMATS = ['png', 'jpg', 'webp'] as const;

/**
 * An output file type.
 */
export type ImageFormat = (typeof IMAGE_FORMATS)[number];

const namedFormat = z.strictObject({
  format: z.enum(IMAGE_FORMATS),
  quality: z.number().int().min(1).max(100).optional(),
  max_kb: z.number().int().positive().optional(),
});

/**
 * A named output format: the file type, its quality (1 to 100) and the largest file.
 */
export type NamedFormat = z.infer<typeof namedFormat>;

const setName = /^[a-z][a-z0-9-]*\.[a-z0-9][a-z0-9-]*$/;

const imageSets = z.strictObject({
  description: z.string().min(1),
  sizes: z.record(z.string().regex(setName), namedSize),
  formats: z.record(z.string().regex(setName), namedFormat),
});

const SETS = imageSets.parse(shipped);

/**
 * The named sizes (`data/image-sets.json`), by `<set>.<member>`.
 */
export const IMAGE_SIZES: Readonly<Record<string, NamedSize>> = SETS.sizes;

/**
 * The named formats (`data/image-sets.json`), by `<set>.<member>`.
 */
export const OUTPUT_FORMATS: Readonly<Record<string, NamedFormat>> = SETS.formats;

/**
 * The house safe inset of a canvas with no named size: 5% of its shorter side.
 */
export function defaultSafe(width: number, height: number): SafeInsets {
  const inset = Math.round(Math.min(width, height) * 0.05);
  return { top: inset, right: inset, bottom: inset, left: inset };
}

/**
 * Reads a size argument: a named size (`instagram.post`) or `<width>x<height>` (`1200x800`, with
 * the house safe inset). Throws a ToolFailure that lists the names for anything else.
 */
export function resolveSize(text: string): NamedSize & { name: string } {
  const named = IMAGE_SIZES[text];
  if (named !== undefined) return { ...named, name: text };
  const match = /^(\d{1,5})x(\d{1,5})$/.exec(text);
  const width = Number(match?.[1]);
  const height = Number(match?.[2]);
  if (match === null || width < 1 || height < 1 || width > 16384 || height > 16384) {
    throw new ToolFailure(
      `no image size "${text}"`,
      `use <width>x<height> (1 to 16384) or a named size: ${Object.keys(IMAGE_SIZES).join(', ')}`,
    );
  }
  return { name: text, width, height, safe: defaultSafe(width, height) };
}

/**
 * Reads a format argument: a named format (`web.jpg`) or a bare file type (`jpg`).
 */
export function resolveFormat(text: string): NamedFormat & { name: string } {
  const named = OUTPUT_FORMATS[text];
  if (named !== undefined) return { ...named, name: text };
  if ((IMAGE_FORMATS as readonly string[]).includes(text)) {
    return { name: text, format: text as ImageFormat };
  }
  throw new ToolFailure(
    `no image format "${text}"`,
    `use ${IMAGE_FORMATS.join(', ')} or a named format: ${Object.keys(OUTPUT_FORMATS).join(', ')}`,
  );
}

/**
 * The safe area of a canvas as a box.
 */
export function safeBox(width: number, height: number, safe: SafeInsets): Box {
  return {
    x: safe.left,
    y: safe.top,
    width: width - safe.left - safe.right,
    height: height - safe.top - safe.bottom,
  };
}
