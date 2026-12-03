import { z } from 'zod';
import { assetId } from './ids.js';

/**
 * A rectangle in pixels of the video frame: its left and top edge, its width and its height.
 */
export const pixelBox = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number().nonnegative(),
  height: z.number().nonnegative(),
});

/**
 * One word of a caption line, with its start and end in seconds on the clip timeline.
 */
export const captionWord = z.object({
  start: z.number().nonnegative(),
  end: z.number().nonnegative(),
  word: z.string().min(1),
});

/**
 * One caption line: the text shown on screen from `start` to `end` (seconds on the clip
 * timeline), its words, the indices of the words that start a new row (`breaks`; empty for one
 * row, one index for two rows), and `box`, the measured pixel area the drawn text covers
 * (outline and pill included).
 */
export const captionLine = z.object({
  start: z.number().nonnegative(),
  end: z.number().nonnegative(),
  text: z.string().min(1),
  words: z.array(captionWord).min(1),
  breaks: z.array(z.number().int().positive()),
  box: pixelBox,
});

/**
 * How the caption lines are drawn: the font, its size in pixels, the text colour, the colour of
 * the pill behind the word that is spoken and of its text, the outline colour and width in
 * pixels, and the baseline of the text in pixels from the top of the frame. The text is centred
 * on `centre_x`.
 */
export const captionStyle = z.object({
  font_family: z.string().min(1),
  font_weight: z.number().int(),
  font_size: z.number().positive(),
  fill: z.string().min(1),
  highlight: z.string().min(1),
  highlight_text: z.string().min(1),
  outline: z.string().min(1),
  outline_width: z.number().nonnegative(),
  centre_x: z.number(),
  baseline_y: z.number(),
});

/**
 * The named caption positions, from top to bottom of the safe zone.
 */
export const CAPTION_POSITIONS = ['top', 'middle', 'bottom'] as const;

/**
 * Where the captions sit on the frame: `bottom` (the last row's baseline at 70% of the frame
 * height, above the platform's own text and buttons), `middle` (the captions centred in the safe
 * zone), `top` (at the top edge of the safe zone), or a number from 0 to 1: the top of the
 * captions at that fraction of the free height of the safe zone (0 the top edge, 1 the bottom
 * edge). Every caption of a plan shares one baseline, so the place counts for the tallest one.
 */
export const captionPosition = z.union([z.enum(CAPTION_POSITIONS), z.number().min(0).max(1)]);

/**
 * A caption position.
 */
export type CaptionPosition = z.infer<typeof captionPosition>;

/**
 * A caption plan: the file that `mycs run captions.make` makes and `captions.burn` draws. It
 * names the clip and the transcript it was made from, the clip's stretch of the source
 * (`source_in_s`–`source_out_s`), the frame size, the safe zone in pixels, the caption position
 * (a plan made before positions existed has none and sits at `bottom`), the style, the line
 * limits it was made with, and the lines.
 */
export const captionPlan = z.object({
  clip: assetId,
  transcript: assetId,
  source_in_s: z.number().nonnegative(),
  source_out_s: z.number().positive(),
  duration_s: z.number().positive(),
  frame: z.object({ width: z.number().int().positive(), height: z.number().int().positive() }),
  safe_zone: pixelBox,
  position: captionPosition.optional(),
  style: captionStyle,
  max_chars: z.number().int().positive(),
  min_on_screen_s: z.number().positive(),
  lines: z.array(captionLine),
});

/**
 * A caption plan.
 */
export type CaptionPlan = z.infer<typeof captionPlan>;

/**
 * One caption line of a plan.
 */
export type CaptionLine = z.infer<typeof captionLine>;

/**
 * How a plan's lines are drawn.
 */
export type CaptionStyle = z.infer<typeof captionStyle>;

/**
 * A rectangle in pixels.
 */
export type PixelBox = z.infer<typeof pixelBox>;
