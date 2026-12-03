import { join } from 'node:path';
import { Resvg, type ResvgRenderOptions } from '@resvg/resvg-js';
import { findInstalledFile } from '../../core/installed-file.js';
import type { TextLayer } from '../../core/schema/design.js';

/**
 * The font family of design text: IBM Plex Sans (OFL), shipped in `data/fonts/` in a regular
 * (400) and a bold (700) weight. System fonts stay off, so every machine draws the same pixels.
 */
export const DESIGN_FONT = 'IBM Plex Sans';

let fontFiles: string[] | undefined;

/**
 * The render options of every design SVG: the shipped fonts only, a transparent background.
 */
export function designRenderOptions(): ResvgRenderOptions {
  fontFiles ??= ['IBMPlexSans-Regular.ttf', 'IBMPlexSans-Bold.ttf'].map((name) =>
    findInstalledFile(import.meta.url, join('data', 'fonts', 'ibm-plex-sans', name)),
  );
  return {
    background: 'rgba(0,0,0,0)',
    font: { fontFiles, loadSystemFonts: false, defaultFontFamily: DESIGN_FONT },
  };
}

/**
 * Escapes text for an SVG text node or attribute.
 */
export function escapeXml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/**
 * The font attributes of a text element.
 */
export function fontAttributes(size: number, weight: number, letterSpacingEm: number): string {
  const spacing = letterSpacingEm === 0 ? '' : ` letter-spacing="${letterSpacingEm * size}"`;
  return `font-family="${DESIGN_FONT}" font-weight="${weight}" font-size="${size}"${spacing} xml:space="preserve"`;
}

/**
 * The ink of a text run: its left edge from the text origin and its width, in pixels. Zero for
 * blank text.
 */
export interface Ink {
  /**
   * The left edge of the ink from the text origin.
   */
  left: number;
  /**
   * The width of the ink.
   */
  width: number;
}

const inks = new Map<string, Ink>();

/**
 * Measures the ink of one line of text with resvg, at a size, weight and letter spacing.
 * Measured once per line and style.
 */
export function measureLine(text: string, size: number, weight: number, spacing: number): Ink {
  const key = `${size}|${weight}|${spacing}|${text}`;
  const known = inks.get(key);
  if (known !== undefined) return known;
  const origin = size * 2;
  const width = Math.ceil(origin * 2 + size * text.length * 1.2);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${origin * 2}"><text x="${origin}" y="${origin}" ${fontAttributes(size, weight, spacing)}>${escapeXml(text)}</text></svg>`;
  const bbox = new Resvg(svg, designRenderOptions()).getBBox();
  const ink =
    bbox === undefined ? { left: 0, width: 0 } : { left: bbox.x - origin, width: bbox.width };
  inks.set(key, ink);
  return ink;
}

const metrics = new Map<number, { cap: number; descent: number }>();

/**
 * The cap height and the descender depth of a weight, as fractions of the font size, measured on
 * `H` and `g`.
 */
export function fontMetrics(weight: number): { cap: number; descent: number } {
  const known = metrics.get(weight);
  if (known !== undefined) return known;
  const size = 1000;
  const measure = (text: string) =>
    new Resvg(
      `<svg xmlns="http://www.w3.org/2000/svg" width="3000" height="3000"><text x="500" y="2000" ${fontAttributes(size, weight, 0)}>${text}</text></svg>`,
      designRenderOptions(),
    ).getBBox();
  const cap = measure('H');
  const low = measure('g');
  const found = {
    cap: cap === undefined ? 0.7 : (2000 - cap.y) / size,
    descent: low === undefined ? 0.22 : (low.y + low.height - 2000) / size,
  };
  metrics.set(weight, found);
  return found;
}

/**
 * One line of laid-out text: its text, the x and baseline of its origin, and its ink.
 */
export interface PlacedLine {
  /**
   * The text of the line.
   */
  text: string;
  /**
   * The x of the text origin.
   */
  x: number;
  /**
   * The y of the baseline.
   */
  baseline: number;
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
 * A text layer laid out in its box: the size it got, its lines, whether it fits, and why not.
 */
export interface TextLayout {
  /**
   * The font size used, in pixels.
   */
  size: number;
  /**
   * The lines.
   */
  lines: PlacedLine[];
  /**
   * True when the lines fit the box and `max_lines`.
   */
  fits: boolean;
  /**
   * Why the text does not fit, when it does not.
   */
  problem?: string;
  /**
   * The height of the text block from the cap top of the first line to the descender of the last.
   */
  blockHeight: number;
}

/*
 * Breaks a text into lines that fit a width: line breaks in the text stay, and words wrap
 * greedily. A word wider than the box gets a line of its own (and the layout does not fit).
 */
function wrap(
  text: string,
  width: number,
  size: number,
  weight: number,
  spacing: number,
): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter((part) => part !== '')) {
      const candidate = line === '' ? word : `${line} ${word}`;
      if (line !== '' && measureLine(candidate, size, weight, spacing).width > width) {
        lines.push(line);
        line = word;
      } else {
        line = candidate;
      }
    }
    lines.push(line);
  }
  return lines;
}

/*
 * Lays out a text at one size: wraps it, places each line by `align`, and the block by `valign`.
 */
function layoutAt(layer: TextLayer, text: string, size: number): TextLayout {
  const { box, weight, letter_spacing: spacing } = layer;
  const lines = wrap(text, box.width, size, weight, spacing);
  const { cap, descent } = fontMetrics(weight);
  const step = size * layer.line_height;
  const blockHeight = (lines.length - 1) * step + (cap + descent) * size;
  const free = box.height - blockHeight;
  const offset = layer.valign === 'top' ? 0 : layer.valign === 'middle' ? free / 2 : free;
  const placed = lines.map((line, index) => {
    const ink = measureLine(line, size, weight, spacing);
    const inkX =
      layer.align === 'left'
        ? box.x
        : layer.align === 'center'
          ? box.x + (box.width - ink.width) / 2
          : box.x + box.width - ink.width;
    return {
      text: line,
      x: inkX - ink.left,
      baseline: box.y + offset + cap * size + index * step,
      inkX,
      inkWidth: ink.width,
    };
  });
  const widest = Math.max(0, ...placed.map((line) => line.inkWidth));
  const problems = [
    ...(lines.length > layer.max_lines
      ? [`${lines.length} lines, max_lines ${layer.max_lines}`]
      : []),
    ...(widest > box.width + 0.5
      ? [`a line ${Math.ceil(widest)} px wide in a ${box.width} px box`]
      : []),
    ...(blockHeight > box.height + 0.5
      ? [`${Math.ceil(blockHeight)} px tall in a ${box.height} px box`]
      : []),
  ];
  return {
    size,
    lines: placed,
    fits: problems.length === 0,
    blockHeight,
    ...(problems.length === 0 ? {} : { problem: problems.join(', ') }),
  };
}

/**
 * Lays out a text layer in its box: at `size`, then (auto-fit) at smaller sizes in steps of about
 * 4% down to `min_size`, until it fits `max_lines` and the box. Returns the first fit, or the
 * layout at the smallest size with the reason it does not fit.
 */
export function layoutText(layer: TextLayer, text: string): TextLayout {
  const shown = layer.uppercase ? text.toUpperCase() : text;
  const smallest = Math.min(layer.min_size ?? layer.size, layer.size);
  let size = layer.size;
  for (;;) {
    const layout = layoutAt(layer, shown, size);
    if (layout.fits || size <= smallest) return layout;
    size = Math.max(smallest, Math.round((size - Math.max(1, size * 0.04)) * 10) / 10);
  }
}
