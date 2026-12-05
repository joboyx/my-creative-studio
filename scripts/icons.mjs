import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { Resvg } from '@resvg/resvg-js';

/*
 * Writes the icon files from the one source, docs/images/icon.svg: the README icon and the
 * studio page favicons, which Vite copies from viewer/public/ into dist/viewer/. Run it after a
 * change to the source with `npm run icons`, and commit the output.
 */
const SOURCE = 'docs/images/icon.svg';
const svg = readFileSync(SOURCE, 'utf8');

/**
 * Renders an SVG text to a square PNG file.
 *
 * @param {string} text The SVG document.
 * @param {number} size The width and height of the PNG, in pixels.
 * @param {string} path The PNG file to write.
 */
function renderPng(text, size, path) {
  const png = new Resvg(text, { fitTo: { mode: 'width', value: size } }).render().asPng();
  writeFileSync(path, png);
  console.log(`wrote ${path} (${size} px)`);
}

mkdirSync('viewer/public', { recursive: true });
renderPng(svg, 256, 'docs/images/icon.png');
copyFileSync(SOURCE, 'viewer/public/favicon.svg');
console.log('wrote viewer/public/favicon.svg');
renderPng(svg, 32, 'viewer/public/favicon-32.png');
// iOS rounds the corners of a home screen icon itself, and shows a transparent corner as black.
const square = svg.replace(/ rx="\d+"/, '');
if (square === svg) throw new Error(`${SOURCE}: no rx on the background rect to remove`);
renderPng(square, 180, 'viewer/public/apple-touch-icon.png');
