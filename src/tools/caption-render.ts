import { join } from 'node:path';
import { Resvg, type ResvgRenderOptions } from '@resvg/resvg-js';
import { findInstalledFile } from '../core/installed-file.js';
import type { CaptionStyle, PixelBox } from '../core/schema/caption-plan.js';

/**
 * The caption font: IBM Plex Sans Bold, bundled in `data/fonts/` (OFL). resvg reads TTF only.
 */
export const CAPTION_FONT = { family: 'IBM Plex Sans', weight: 700 } as const;

/*
 * The geometry of a caption line, in em (multiples of the font size): the gap between words, and
 * the pill behind the spoken word (its padding left and right, its top above and its bottom below
 * the baseline, and its corner radius).
 */
const WORD_GAP_EM = 0.32;
const PILL = { padX: 0.16, top: 0.86, bottom: 0.28, radius: 0.22 } as const;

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
  const gap = WORD_GAP_EM * style.font_size;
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
 * The SVG of one caption state: the words of one line at `style.baseline_y`, filled with
 * `style.fill` and outlined with `style.outline`; the word at `highlight` (an index into
 * `words`) sits on a rounded pill of `style.highlight` in `style.highlight_text`, edged with a
 * thin outline, so it reads on any background (a yellow one too). No words gives an empty frame.
 */
export function captionSvg(
  frame: Frame,
  style: CaptionStyle,
  words: readonly string[],
  highlight?: number,
): string {
  const size = style.font_size;
  const parts = layoutLine(style, words).map((placed, index) => {
    const text = escapeXml(placed.word);
    if (index !== highlight) {
      return `<text x="${placed.x}" y="${style.baseline_y}" ${textAttributes(style)} fill="${style.fill}" stroke="${style.outline}" stroke-width="${style.outline_width}" stroke-linejoin="round" paint-order="stroke">${text}</text>`;
    }
    const pill = `<rect x="${placed.inkX - PILL.padX * size}" y="${style.baseline_y - PILL.top * size}" width="${placed.inkWidth + 2 * PILL.padX * size}" height="${(PILL.top + PILL.bottom) * size}" rx="${PILL.radius * size}" fill="${style.highlight}" stroke="${style.outline}" stroke-width="${style.outline_width / 2}"/>`;
    return `${pill}<text x="${placed.x}" y="${style.baseline_y}" ${textAttributes(style)} fill="${style.highlight_text}">${text}</text>`;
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
): PixelBox | undefined {
  const bbox = new Resvg(
    captionSvg(frame, style, words, highlight),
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
): Buffer {
  return new Resvg(captionSvg(frame, style, words, highlight), renderOptions(style))
    .render()
    .asPng();
}
