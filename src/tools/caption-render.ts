import { join } from 'node:path';
import { Resvg, type ResvgRenderOptions } from '@resvg/resvg-js';
import { findInstalledFile } from '../core/installed-file.js';
import type { CaptionStyle, PixelBox } from '../core/schema/caption-plan.js';

/**
 * The caption font: IBM Plex Sans Bold, bundled in `data/fonts/` (OFL). resvg reads TTF only.
 */
export const CAPTION_FONT = { family: 'IBM Plex Sans', weight: 700 } as const;

/*
 * The geometry of a caption line, in em (multiples of the font size): the clear space between
 * the pill of the spoken word and the outline of the word beside it, and the pill behind the
 * spoken word (its padding left and right, its top above and its bottom below the baseline, and
 * its corner radius).
 */
const PILL_CLEAR_EM = 0.12;
// The distance between the baselines of two rows of one caption, in em.
const ROW_HEIGHT_EM = 1.25;
const PILL = { padX: 0.16, top: 0.86, bottom: 0.28, radius: 0.22 } as const;

/**
 * The gap between the ink of two words of a line, in pixels: room for the pill's padding and its
 * outline ring on one side, half the outline of the word beside it, and the clear space between
 * them. Every gap is the same, so words do not move when the spoken word changes.
 */
export function wordGap(style: CaptionStyle): number {
  return (PILL.padX + PILL_CLEAR_EM) * style.font_size + style.outline_width * 1.5;
}

/**
 * The frame size of a caption image, in pixels.
 */
export interface Frame {
  /**
   * The width in pixels.
   */
  width: number;
  /**
   * The height in pixels.
   */
  height: number;
}

let fontFile: string | undefined;

/**
 * The bundled bold font file, found beside the installed CLI (the bundle in `dist/`, the source
 * in `src/tools/`).
 */
function captionFontFile(): string {
  fontFile ??= findInstalledFile(
    import.meta.url,
    join('data', 'fonts', 'ibm-plex-sans', 'IBMPlexSans-Bold.ttf'),
  );
  return fontFile;
}

// System fonts off, so every machine draws the same pixels with the bundled font only.
function renderOptions(style: CaptionStyle): ResvgRenderOptions {
  return {
    background: 'rgba(0,0,0,0)',
    font: {
      fontFiles: [captionFontFile()],
      loadSystemFonts: false,
      defaultFontFamily: style.font_family,
    },
  };
}

function escapeXml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function textAttributes(style: CaptionStyle): string {
  return `font-family="${style.font_family}" font-weight="${style.font_weight}" font-size="${style.font_size}"`;
}

/*
 * The ink of one word at the style's font size: its left edge from the text origin and its
 * width, without outline. Measured once per word and size.
 */
const inks = new Map<string, { left: number; width: number }>();

function wordInk(style: CaptionStyle, word: string): { left: number; width: number } {
  const key = `${style.font_family}|${style.font_weight}|${style.font_size}|${word}`;
  const known = inks.get(key);
  if (known !== undefined) return known;
  const origin = style.font_size;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${origin * 2}" height="${origin * 2}"><text x="${origin}" y="${origin}" ${textAttributes(style)}>${escapeXml(word)}</text></svg>`;
  const bbox = new Resvg(svg, renderOptions(style)).getBBox();
  const ink =
    bbox === undefined ? { left: 0, width: 0 } : { left: bbox.x - origin, width: bbox.width };
  inks.set(key, ink);
  return ink;
}

/**
 * One word placed on a caption line: the x of its text origin, and the left edge and width of its
 * ink, in pixels.
 */
export interface PlacedWord {
  /**
   * The word.
   */
  word: string;
  /**
   * The x of the text origin.
   */
  x: number;
  /**
   * The left edge of the ink.
   */
  inkX: number;
  /**
   * The width of the ink.
   */
  inkWidth: number;
}

/**
 * Places the words of one line side by side, a fixed gap apart, centred on `style.centre_x`.
 * Each word is its own text element, so the pill behind the spoken word sits exactly on it.
 */
export function layoutLine(style: CaptionStyle, words: readonly string[]): PlacedWord[] {
  const measured = words.map((word) => ({ word, ink: wordInk(style, word) }));
  const gap = wordGap(style);
  const total =
    measured.reduce((sum, { ink }) => sum + ink.width, 0) + gap * Math.max(0, words.length - 1);
  let cursor = style.centre_x - total / 2;
  return measured.map(({ word, ink }) => {
    const placed = { word, x: cursor - ink.left, inkX: cursor, inkWidth: ink.width };
    cursor += ink.width + gap;
    return placed;
  });
}

/**
 * Splits the words of a caption into its rows at the word indices of `breaks`.
 */
export function captionRows<T>(words: readonly T[], breaks: readonly number[]): T[][] {
  const starts = [0, ...breaks, words.length];
  return starts.slice(0, -1).map((from, index) => words.slice(from, starts[index + 1]));
}

/**
 * The SVG of one caption state: the words of one caption in rows (split at `breaks`), the last
 * row at `style.baseline_y` and earlier rows above it, filled with `style.fill` and outlined with
 * `style.outline`; the word at `highlight` (an index into `words`) sits on a rounded pill of
 * `style.highlight` in `style.highlight_text`, edged with a solid ring of `style.outline` as wide
 * as the word outline, so the pill keeps its edge on any background (a yellow one too). No words
 * gives an empty frame.
 */
export function captionSvg(
  frame: Frame,
  style: CaptionStyle,
  words: readonly string[],
  highlight?: number,
  breaks: readonly number[] = [],
): string {
  const size = style.font_size;
  const rows = captionRows(words, breaks);
  let first = 0;
  const parts = rows.flatMap((row, rowIndex) => {
    const baseline = style.baseline_y - (rows.length - 1 - rowIndex) * ROW_HEIGHT_EM * size;
    const offset = first;
    first += row.length;
    return layoutLine(style, row).map((placed, index) => {
      const text = escapeXml(placed.word);
      if (offset + index !== highlight) {
        return `<text x="${placed.x}" y="${baseline}" ${textAttributes(style)} fill="${style.fill}" stroke="${style.outline}" stroke-width="${style.outline_width}" stroke-linejoin="round" paint-order="stroke">${text}</text>`;
      }
      const x = placed.inkX - PILL.padX * size;
      const y = baseline - PILL.top * size;
      const width = placed.inkWidth + 2 * PILL.padX * size;
      const height = (PILL.top + PILL.bottom) * size;
      // A solid ring of the outline colour around the pill, the width of the word outline.
      const ring = style.outline_width;
      const edge = `<rect x="${x - ring}" y="${y - ring}" width="${width + 2 * ring}" height="${height + 2 * ring}" rx="${PILL.radius * size + ring}" fill="${style.outline}"/>`;
      const pill = `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${PILL.radius * size}" fill="${style.highlight}"/>`;
      return `${edge}${pill}<text x="${placed.x}" y="${baseline}" ${textAttributes(style)} fill="${style.highlight_text}">${text}</text>`;
    });
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${frame.width}" height="${frame.height}">${parts.join('')}</svg>`;
}

/**
 * The pixel area one caption state covers (outline and pill included), not cut at the frame
 * edge, so a line too wide shows; undefined when nothing is drawn.
 */
export function captionBox(
  frame: Frame,
  style: CaptionStyle,
  words: readonly string[],
  highlight?: number,
  breaks: readonly number[] = [],
): PixelBox | undefined {
  const bbox = new Resvg(
    captionSvg(frame, style, words, highlight, breaks),
    renderOptions(style),
  ).getBBox();
  return bbox === undefined
    ? undefined
    : { x: bbox.x, y: bbox.y, width: bbox.width, height: bbox.height };
}

/**
 * Draws one caption state (see `captionSvg`) with resvg to a transparent PNG of the whole frame.
 */
export function drawCaption(
  frame: Frame,
  style: CaptionStyle,
  words: readonly string[],
  highlight?: number,
  breaks: readonly number[] = [],
): Buffer {
  return new Resvg(captionSvg(frame, style, words, highlight, breaks), renderOptions(style))
    .render()
    .asPng();
}
