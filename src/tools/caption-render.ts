import { join } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { findInstalledFile } from '../core/installed-file.js';
import type { CaptionStyle, PixelBox } from '../core/schema/caption-plan.js';

/**
 * The caption font: IBM Plex Sans Bold, bundled in `data/fonts/` (OFL). resvg reads TTF only.
 */
export const CAPTION_FONT = { family: 'IBM Plex Sans', weight: 700 } as const;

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

/**
 * One drawn caption state: a transparent PNG of the whole frame, and the pixel area the text
 * covers (outline included), or undefined when nothing is drawn.
 */
export interface DrawnCaption {
  /**
   * The PNG file content.
   */
  png: Buffer;
  /**
   * The area the drawn text covers.
   */
  box: PixelBox | undefined;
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

function escapeXml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/**
 * The SVG of one caption state: the words on one line, centred on `style.centre_x` at
 * `style.baseline_y`, filled with `style.fill` and outlined; the word at `highlight` (an index
 * into `words`) is filled with `style.highlight`. No words gives an empty frame.
 */
export function captionSvg(
  frame: Frame,
  style: CaptionStyle,
  words: readonly string[],
  highlight?: number,
): string {
  const spans = words
    .map(
      (word, index) =>
        `<tspan${index === highlight ? ` fill="${style.highlight}"` : ''}>${escapeXml(word)}</tspan>`,
    )
    .join(' ');
  const text =
    words.length === 0
      ? ''
      : `<text x="${style.centre_x}" y="${style.baseline_y}" text-anchor="middle" font-family="${style.font_family}" font-weight="${style.font_weight}" font-size="${style.font_size}" fill="${style.fill}" stroke="${style.outline}" stroke-width="${style.outline_width}" stroke-linejoin="round" paint-order="stroke">${spans}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${frame.width}" height="${frame.height}">${text}</svg>`;
}

/**
 * Draws one caption state (see `captionSvg`) with resvg and the bundled font only (no system
 * fonts, so every machine draws the same pixels) to a transparent PNG of the whole frame.
 */
export function drawCaption(
  frame: Frame,
  style: CaptionStyle,
  words: readonly string[],
  highlight?: number,
): DrawnCaption {
  const resvg = new Resvg(captionSvg(frame, style, words, highlight), {
    background: 'rgba(0,0,0,0)',
    font: {
      fontFiles: [captionFontFile()],
      loadSystemFonts: false,
      defaultFontFamily: style.font_family,
    },
  });
  // getBBox includes the outline and is not cut at the frame edge, so a line too wide shows.
  const bbox = resvg.getBBox();
  const box =
    bbox === undefined
      ? undefined
      : { x: bbox.x, y: bbox.y, width: bbox.width, height: bbox.height };
  return { png: resvg.render().asPng(), box };
}
