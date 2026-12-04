import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';
import { expect, it } from 'vitest';

const boldFont = fileURLToPath(
  new URL('../data/fonts/ibm-plex-sans/IBMPlexSans-Bold.ttf', import.meta.url),
);

it('renders a caption line with the committed bold font to a transparent PNG', () => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="60">' +
    '<text x="10" y="42" font-family="IBM Plex Sans" font-weight="700" font-size="32" fill="#ffffff">Hello captions</text>' +
    '</svg>';
  // System fonts off: the text can only draw if the committed font file loads.
  const image = new Resvg(svg, {
    background: 'rgba(0,0,0,0)',
    font: { fontFiles: [boldFont], loadSystemFonts: false, defaultFontFamily: 'IBM Plex Sans' },
  }).render();

  const png = image.asPng();
  expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  expect([image.width, image.height]).toEqual([400, 60]);

  // `pixels` is a native getter that copies the whole image on each read, so read it once: a read
  // per pixel copied 96 KB 24,000 times and took seconds on a loaded runner.
  const pixels = image.pixels;
  let drawnPixels = 0;
  for (let alpha = 3; alpha < pixels.length; alpha += 4) {
    if (pixels[alpha]! > 0) drawnPixels += 1;
  }
  // 14 bold glyphs at 32 px cover well over 1,000 pixels; a missing font draws none.
  expect(drawnPixels).toBeGreaterThan(1000);
  // The background stays transparent: the text covers only part of the image.
  expect(drawnPixels).toBeLessThan(400 * 60);
});
