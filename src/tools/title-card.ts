import { join } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { findInstalledFile } from '../core/installed-file.js';

/**
 * What a title card shows: the title, an optional subtitle, and the colours.
 */
export interface TitleCard {
  /**
   * The title, in bold.
   */
  title: string;
  /**
   * A smaller line under the title.
   */
  subtitle?: string;
  /**
   * The background colour, such as `#0b0d12`.
   */
  background: string;
  /**
   * The text colour.
   */
  color: string;
}

let fonts: string[] | undefined;

// The bundled IBM Plex Sans (OFL), so every machine draws the same pixels.
function fontFiles(): string[] {
  fonts ??= ['Bold', 'Regular'].map((weight) =>
    findInstalledFile(
      import.meta.url,
      join('data', 'fonts', 'ibm-plex-sans', `IBMPlexSans-${weight}.ttf`),
    ),
  );
  return fonts;
}

function escapeXml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/*
 * The average advance of a character of IBM Plex Sans, in em: Bold for the title, Regular for
 * the subtitle. Text widths are estimated with them.
 */
const BOLD_EM = 0.6;
const REGULAR_EM = 0.52;

/**
 * The width the text of a title card keeps to: 80% of the centre column a 9:16 crop of the frame
 * keeps (the whole width when the frame is 9:16 or narrower), so a card in a 16:9 cut stays
 * whole when the cut is reframed to 9:16, 4:5 or 1:1.
 */
export function titleColumn(width: number, height: number): number {
  return Math.round(Math.min(width, (height * 9) / 16) * 0.8);
}

/**
 * Breaks a text into lines of at most `chars` characters, at spaces (a longer word stays whole).
 */
export function wrapWords(text: string, chars: number): string[] {
  const lines: string[] = [];
  for (const word of text.split(/\s+/).filter((part) => part !== '')) {
    const last = lines.at(-1);
    if (last !== undefined && last.length + 1 + word.length <= chars) {
      lines[lines.length - 1] = `${last} ${word}`;
    } else {
      lines.push(word);
    }
  }
  return lines;
}

/**
 * The SVG of a title card of `width`x`height`: the title centred in bold at up to 9% of the
 * height (smaller for a long title, to fit the centre column of `titleColumn`), the subtitle
 * under it at 45% of the title size, wrapped to the same column.
 */
export function titleCardSvg(card: TitleCard, width: number, height: number): string {
  const column = titleColumn(width, height);
  const titleSize = Math.round(
    Math.min(height * 0.09, column / (Math.max(card.title.length, 1) * BOLD_EM)),
  );
  const subtitleSize = Math.max(12, Math.round(titleSize * 0.45));
  const rows =
    card.subtitle === undefined
      ? []
      : wrapWords(card.subtitle, Math.max(8, Math.floor(column / (subtitleSize * REGULAR_EM))));
  const lineGap = subtitleSize * 1.35;
  const block = titleSize + (rows.length === 0 ? 0 : subtitleSize * 0.6 + rows.length * lineGap);
  const titleY = Math.round((height - block) / 2 + titleSize * 0.8);
  const text = (y: number, size: number, weight: number, body: string, opacity = 1) =>
    `<text x="${width / 2}" y="${Math.round(y)}" text-anchor="middle" font-family="IBM Plex Sans" font-weight="${weight}" font-size="${size}" fill="${card.color}" fill-opacity="${opacity}">${escapeXml(body)}</text>`;
  const parts = [
    `<rect width="${width}" height="${height}" fill="${card.background}"/>`,
    text(titleY, titleSize, 700, card.title),
    ...rows.map((row, index) =>
      text(titleY + subtitleSize * 0.6 + (index + 1) * lineGap, subtitleSize, 400, row, 0.8),
    ),
  ];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${parts.join('')}</svg>`;
}

/**
 * Draws a title card to a PNG with resvg and the bundled font.
 */
export function drawTitleCard(card: TitleCard, width: number, height: number): Buffer {
  return new Resvg(titleCardSvg(card, width, height), {
    font: { fontFiles: fontFiles(), loadSystemFonts: false, defaultFontFamily: 'IBM Plex Sans' },
  })
    .render()
    .asPng();
}
