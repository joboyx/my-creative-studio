import { readFileSync, writeFileSync } from 'node:fs';
import { basename, extname, isAbsolute, join, relative, sep } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { z } from 'zod';
import {
  type DesignLayer,
  type DesignSpec,
  type TextLayer,
  designSpec,
} from '../../core/schema/design.js';
import type { LoadedSettings } from '../../core/settings/schema.js';
import { findAsset, ownWorkRights } from '../../core/tools/assets.js';
import { type ToolCheckResult, ToolFailure, type ToolRun } from '../../core/tools/contract.js';
import { runMedia } from '../ffmpeg.js';
import { round3 } from '../measure.js';
import { withOverrides } from '../profile.js';
import { contrastRatio, imageSize, luminance } from '../image/pixels.js';
import { type Box, type NamedSize, resolveSize, safeBox } from '../image/sets.js';
import {
  type TextLayout,
  designRenderOptions,
  escapeXml,
  fontAttributes,
  fontMetrics,
  layoutText,
} from './layout.js';

/**
 * The contrast thresholds of design text (WCAG 2): `min_contrast` for normal text and
 * `min_contrast_large` for large text (24 px and up, or bold from 18.66 px). The settings key
 * `checks` overrides them as `design.min_contrast` and `design.min_contrast_large`.
 */
export const DESIGN_THRESHOLDS = { min_contrast: 4.5, min_contrast_large: 3 } as const;

/**
 * The share of the pixels around a text's letters that may fall under the contrast threshold:
 * the measured value is the contrast at this percentile, so a few dark specks in a photo do not
 * fail a headline, and a busy patch behind a word does.
 */
export const CONTRAST_PERCENTILE = 0.1;

/**
 * An image a layer places, read from the project: its data URI and its size in pixels.
 */
export interface PlacedImage {
  /**
   * The `data:` URI of the image.
   */
  href: string;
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
 * A design ready to draw: the canvas, its safe area, the layers in order (the text of each text
 * layer with its slide tokens filled in) and the images they place, by asset id.
 */
export interface DesignPlan {
  /**
   * The canvas size and its safe insets and avoid boxes.
   */
  canvas: NamedSize & { name: string };
  /**
   * The background colour.
   */
  background: string;
  /**
   * The layers, drawn in order.
   */
  layers: DesignLayer[];
  /**
   * The images the layers place, by asset id.
   */
  images: ReadonlyMap<string, PlacedImage>;
}

/*
 * A colour as SVG wants it: `#rrggbb` and an opacity from the `aa` of `#rrggbbaa`.
 */
function paint(colour: string): { hex: string; alpha: number } {
  return colour.length === 9
    ? { hex: colour.slice(0, 7), alpha: round3(parseInt(colour.slice(7), 16) / 255) }
    : { hex: colour, alpha: 1 };
}

function fillAttributes(colour: string, name = 'fill'): string {
  const { hex, alpha } = paint(colour);
  return alpha === 1 ? `${name}="${hex}"` : `${name}="${hex}" ${name}-opacity="${alpha}"`;
}

/**
 * Where a cover or contain fit draws an image in its box, in canvas pixels.
 */
export function imagePlacement(
  layer: Extract<DesignLayer, { type: 'image' }>,
  image: { width: number; height: number },
): Box {
  const { box } = layer;
  const scale =
    layer.fit === 'cover'
      ? Math.max(box.width / image.width, box.height / image.height)
      : Math.min(box.width / image.width, box.height / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  if (layer.fit === 'contain') {
    return {
      x: box.x + (box.width - width) / 2,
      y: box.y + (box.height - height) / 2,
      width,
      height,
    };
  }
  const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);
  return {
    x: clamp(box.x + box.width / 2 - layer.focus[0] * width, box.x + box.width - width, box.x),
    y: clamp(box.y + box.height / 2 - layer.focus[1] * height, box.y + box.height - height, box.y),
    width,
    height,
  };
}

/*
 * The text elements of a laid-out text layer. `fillOnly` draws the letters alone in white, as the
 * mask the checks read.
 */
function textElements(layer: TextLayer, layout: TextLayout, fillOnly: boolean): string {
  const attributes = fontAttributes(layout.size, layer.weight, layer.letter_spacing);
  return layout.lines
    .map((line) => {
      const text = escapeXml(line.text);
      if (fillOnly)
        return `<text x="${line.x}" y="${line.baseline}" ${attributes} fill="#ffffff">${text}</text>`;
      const stroke =
        layer.stroke === undefined
          ? ''
          : ` ${fillAttributes(layer.stroke.colour, 'stroke')} stroke-width="${layer.stroke.width}" stroke-linejoin="round" paint-order="stroke"`;
      return `<text x="${line.x}" y="${line.baseline}" ${attributes} ${fillAttributes(layer.colour)}${stroke}>${text}</text>`;
    })
    .join('');
}

/*
 * The boxes behind the lines of a text layer with a background.
 */
function textBackgrounds(
  layer: TextLayer,
  layout: TextLayout,
  metrics: { cap: number; descent: number },
): string {
  const background = layer.background;
  if (background === undefined) return '';
  const pad = background.padding;
  return layout.lines
    .filter((line) => line.inkWidth > 0)
    .map((line) => {
      const top = line.baseline - metrics.cap * layout.size - pad;
      const height = (metrics.cap + metrics.descent) * layout.size + 2 * pad;
      return `<rect x="${line.inkX - pad}" y="${top}" width="${line.inkWidth + 2 * pad}" height="${height}" rx="${background.radius}" ${fillAttributes(background.colour)}/>`;
    })
    .join('');
}

/**
 * The text layers of a plan laid out, by layer index.
 */
export function layoutTexts(plan: DesignPlan): Map<number, TextLayout> {
  const layouts = new Map<number, TextLayout>();
  plan.layers.forEach((layer, index) => {
    if (layer.type === 'text') layouts.set(index, layoutText(layer, layer.text));
  });
  return layouts;
}

/**
 * The SVG of a design: the background, then each layer in order.
 */
export function designSvg(plan: DesignPlan, layouts: ReadonlyMap<number, TextLayout>): string {
  const { width, height } = plan.canvas;
  const parts: string[] = [
    `<rect width="${width}" height="${height}" ${fillAttributes(plan.background)}/>`,
  ];
  const defs: string[] = [];
  plan.layers.forEach((layer, index) => {
    if (layer.type === 'image') {
      const image = plan.images.get(layer.image);
      if (image === undefined) throw new Error(`no image for ${layer.image}`);
      const at = imagePlacement(layer, image);
      const { box } = layer;
      defs.push(
        `<clipPath id="clip${index}"><rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="${layer.radius}"/></clipPath>`,
      );
      parts.push(
        `<image href="${image.href}" x="${at.x}" y="${at.y}" width="${at.width}" height="${at.height}" preserveAspectRatio="none" clip-path="url(#clip${index})" opacity="${layer.opacity}"/>`,
      );
    } else if (layer.type === 'shape') {
      let fill = layer.fill === undefined ? 'fill="none"' : fillAttributes(layer.fill);
      if (layer.gradient !== undefined) {
        const radians = (layer.gradient.angle * Math.PI) / 180;
        const dx = Math.cos(radians) / 2;
        const dy = Math.sin(radians) / 2;
        const from = paint(layer.gradient.from);
        const to = paint(layer.gradient.to);
        defs.push(
          `<linearGradient id="grad${index}" x1="${0.5 - dx}" y1="${0.5 - dy}" x2="${0.5 + dx}" y2="${0.5 + dy}"><stop offset="0" stop-color="${from.hex}" stop-opacity="${from.alpha}"/><stop offset="1" stop-color="${to.hex}" stop-opacity="${to.alpha}"/></linearGradient>`,
        );
        fill = `fill="url(#grad${index})"`;
      }
      const { box } = layer;
      parts.push(
        layer.shape === 'rect'
          ? `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="${layer.radius}" ${fill} opacity="${layer.opacity}"/>`
          : `<ellipse cx="${box.x + box.width / 2}" cy="${box.y + box.height / 2}" rx="${box.width / 2}" ry="${box.height / 2}" ${fill} opacity="${layer.opacity}"/>`,
      );
    } else {
      const layout = layouts.get(index);
      if (layout === undefined) throw new Error(`text layer ${index} has no layout`);
      parts.push(
        textBackgrounds(layer, layout, fontMetrics(layer.weight)),
        textElements(layer, layout, false),
      );
    }
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs>${defs.join('')}</defs>${parts.join('')}</svg>`;
}

/**
 * The mask SVG of one text layer: its letters alone, white on transparent, on the full canvas.
 */
export function textMaskSvg(plan: DesignPlan, layer: TextLayer, layout: TextLayout): string {
  const { width, height } = plan.canvas;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${textElements(layer, layout, true)}</svg>`;
}

/**
 * What the checks measured on one text layer's pixels.
 */
export interface TextMeasure {
  /**
   * The box of the letters' ink, from the mask, or undefined when nothing was drawn.
   */
  ink: Box | undefined;
  /**
   * The contrast of the text colour against the pixels around its letters, at
   * `CONTRAST_PERCENTILE`, or undefined with no letters.
   */
  contrast: number | undefined;
}

/**
 * Measures one text layer on the rendered pixels: the box of its letters (the mask's ink) and
 * the WCAG contrast between the drawn text colour (the median luminance of the rendered pixels
 * inside the letters) and each rendered pixel in a ring around the letters (`radius` pixels
 * wide), at `CONTRAST_PERCENTILE`. The ring holds what the eye sees next to the letters: the
 * stroke, a line box or the picture.
 */
export function measureText(
  final: Uint8Array,
  mask: Uint8Array,
  width: number,
  height: number,
  radius: number,
): TextMeasure {
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if ((mask[(y * width + x) * 4 + 3] ?? 0) === 0) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  if (right < 0) return { ink: undefined, contrast: undefined };
  const ink = { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
  const x0 = Math.max(0, left - radius);
  const y0 = Math.max(0, top - radius);
  const w = Math.min(width - 1, right + radius) - x0 + 1;
  const h = Math.min(height - 1, bottom + radius) - y0 + 1;
  const alphaAt = (x: number, y: number) => mask[((y0 + y) * width + x0 + x) * 4 + 3] ?? 0;
  const lumAt = (x: number, y: number) => {
    const i = ((y0 + y) * width + x0 + x) * 4;
    return luminance(final[i] ?? 0, final[i + 1] ?? 0, final[i + 2] ?? 0);
  };
  // The drawn text colour: the median luminance inside the letters (fully covered pixels first).
  const inside: number[] = [];
  for (const threshold of [250, 128]) {
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) if (alphaAt(x, y) >= threshold) inside.push(lumAt(x, y));
    if (inside.length > 0) break;
  }
  inside.sort((a, b) => a - b);
  const text = inside[Math.floor(inside.length / 2)] ?? 0;
  // The ring: pixels within `radius` of a letter (a separable square dilation) and not on one.
  const horizontal = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let k = Math.max(0, x - radius); k <= Math.min(w - 1, x + radius); k++) {
        if (alphaAt(k, y) >= 128) {
          horizontal[y * w + x] = 1;
          break;
        }
      }
    }
  }
  const ratios: number[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (alphaAt(x, y) > 0) continue;
      let near = false;
      for (let k = Math.max(0, y - radius); k <= Math.min(h - 1, y + radius) && !near; k++) {
        near = horizontal[k * w + x] === 1;
      }
      if (near) ratios.push(contrastRatio(text, lumAt(x, y)));
    }
  }
  if (ratios.length === 0) return { ink, contrast: undefined };
  ratios.sort((a, b) => a - b);
  const contrast = ratios[Math.floor(ratios.length * CONTRAST_PERCENTILE)] ?? ratios[0] ?? 1;
  return { ink, contrast: Math.round(contrast * 100) / 100 };
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function layerName(layer: TextLayer, index: number): string {
  return (
    layer.name ??
    `text ${index + 1} "${layer.text.slice(0, 24)}${layer.text.length > 24 ? '…' : ''}"`
  );
}

/**
 * Whether a text is large in WCAG terms: 24 px and up, or bold from 18.66 px (14 pt).
 */
export function isLargeText(size: number, weight: number): boolean {
  return size >= 24 || (weight >= 700 && size >= 18.66);
}

/**
 * A rendered design: the PNG, the checks measured on its pixels, and the size each text layer got.
 */
export interface RenderedDesign {
  /**
   * The PNG file bytes.
   */
  png: Buffer;
  /**
   * The checks: `size`, `text_fits`, `text_in_safe` and `contrast`.
   */
  checks: ToolCheckResult[];
  /**
   * The font size each text layer was drawn at, by layer name.
   */
  textSizes: Record<string, number>;
}

/**
 * Draws a design plan with resvg and measures its checks on the rendered pixels:
 * `size` (the PNG against the canvas), `text_fits` (every text layer fits its box and
 * `max_lines`, after auto-fit), `text_in_safe` (the letters of every text layer lie inside the
 * safe area and under no avoid box) and `contrast` (every text layer meets its WCAG threshold;
 * the value is the lowest measured ratio).
 */
export function renderDesign(
  plan: DesignPlan,
  thresholds: { min_contrast: number; min_contrast_large: number } = DESIGN_THRESHOLDS,
): RenderedDesign {
  const layouts = layoutTexts(plan);
  const options = designRenderOptions();
  const rendered = new Resvg(designSvg(plan, layouts), options).render();
  const { width, height } = plan.canvas;
  const final = new Uint8Array(rendered.pixels);
  const safe = safeBox(width, height, plan.canvas.safe);
  const fitProblems: string[] = [];
  const safeProblems: string[] = [];
  const contrastLines: string[] = [];
  const textSizes: Record<string, number> = {};
  let lowest: number | undefined;
  let lowestThreshold: number | undefined;
  let contrastFails = 0;
  plan.layers.forEach((layer, index) => {
    if (layer.type !== 'text') return;
    const layout = layouts.get(index)!;
    const name = layerName(layer, index);
    textSizes[name] = layout.size;
    if (!layout.fits)
      fitProblems.push(`${name}: ${layout.problem ?? 'does not fit'} at ${layout.size} px`);
    const mask = new Resvg(textMaskSvg(plan, layer, layout), options).render().pixels;
    const radius = Math.max(2, Math.round(layout.size * 0.06));
    const measured = measureText(final, new Uint8Array(mask), width, height, radius);
    if (measured.ink !== undefined) {
      const ink = measured.ink;
      const inside =
        ink.x >= safe.x &&
        ink.y >= safe.y &&
        ink.x + ink.width <= safe.x + safe.width &&
        ink.y + ink.height <= safe.y + safe.height;
      if (!inside) {
        safeProblems.push(`${name}: letters at ${ink.x},${ink.y} ${ink.width}x${ink.height} px`);
      }
      for (const avoid of plan.canvas.avoid ?? []) {
        if (overlaps(ink, avoid)) safeProblems.push(`${name}: under ${avoid.why}`);
      }
    }
    if (measured.contrast !== undefined) {
      const threshold = isLargeText(layout.size, layer.weight)
        ? thresholds.min_contrast_large
        : thresholds.min_contrast;
      if (measured.contrast < threshold) contrastFails += 1;
      if (lowest === undefined || measured.contrast < lowest) {
        lowest = measured.contrast;
        lowestThreshold = threshold;
      }
      contrastLines.push(`${name} ${measured.contrast}:1 (needs ${threshold}:1)`);
    }
  });
  const texts = Object.keys(textSizes).length;
  const checks: ToolCheckResult[] = [
    {
      name: 'size',
      metric: 'pixels',
      value: `${rendered.width}x${rendered.height}`,
      threshold: `${width}x${height}`,
      verdict: rendered.width === width && rendered.height === height ? 'pass' : 'fail',
    },
    {
      name: 'text_fits',
      metric: 'overflowing_layers',
      value: fitProblems.length,
      threshold: 0,
      verdict: fitProblems.length === 0 ? 'pass' : 'fail',
      evidence:
        fitProblems.length === 0
          ? `${texts} text ${texts === 1 ? 'layer fits' : 'layers fit'}: ${
              Object.entries(textSizes)
                .map(([n, s]) => `${n} at ${s} px`)
                .join(', ') || 'none'
            }`
          : fitProblems.join('; '),
    },
    {
      name: 'text_in_safe',
      metric: 'problems',
      value: safeProblems.length,
      threshold: 0,
      verdict: safeProblems.length === 0 ? 'pass' : 'fail',
      evidence:
        safeProblems.length === 0
          ? `the letters of every text layer are inside the safe area ${safe.x},${safe.y} ${safe.width}x${safe.height}`
          : safeProblems.join('; '),
    },
    lowest === undefined
      ? { name: 'contrast', verdict: 'pass', evidence: 'no text to measure' }
      : {
          name: 'contrast',
          metric: 'wcag_ratio',
          value: lowest,
          threshold: lowestThreshold ?? thresholds.min_contrast,
          verdict: contrastFails === 0 ? 'pass' : 'fail',
          evidence: `the contrast at the ${CONTRAST_PERCENTILE * 100}th percentile of the pixels around the letters: ${contrastLines.join('; ')}`,
        },
  ];
  return { png: rendered.asPng(), checks, textSizes };
}

/**
 * Reads and checks a design spec file. Throws a ToolFailure that names each problem.
 */
export function readSpec(file: string): DesignSpec {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new ToolFailure(
      `cannot read the design spec ${file}: ${error instanceof Error ? error.message : String(error)}`,
      'pass a JSON file that follows schemas/design.schema.json',
    );
  }
  const parsed = designSpec.safeParse(raw);
  if (!parsed.success) {
    throw new ToolFailure(
      `the design spec is not valid: ${z.prettifyError(parsed.error).replaceAll('\n', ' ')}`,
      'fix the spec; schemas/design.schema.json lists every field',
    );
  }
  return parsed.data;
}

/**
 * The layers of one design: the shared layers, then those of the slide (1-based) of a carousel,
 * then the overlay, with `{slide}` and `{slides}` filled into the text. Throws a ToolFailure for a missing or
 * extra `--slide`.
 */
export function slideLayers(spec: DesignSpec, slide: number | undefined): DesignLayer[] {
  const slides = spec.slides;
  if (slides === undefined) {
    if (slide !== undefined)
      throw new ToolFailure('--slide needs a spec with slides', 'leave --slide out');
    return [...spec.layers, ...spec.overlay];
  }
  if (slide === undefined || !Number.isInteger(slide) || slide < 1 || slide > slides.length) {
    throw new ToolFailure(
      `the spec has ${slides.length} slides: --slide must be 1 to ${slides.length}`,
      'render each slide with its own run: --slide 1 --slot slide-1, and so on',
    );
  }
  const fill = (text: string) =>
    text.replaceAll('{slide}', String(slide)).replaceAll('{slides}', String(slides.length));
  return [...spec.layers, ...(slides[slide - 1]?.layers ?? []), ...spec.overlay].map((layer) =>
    layer.type === 'text' ? { ...layer, text: fill(layer.text) } : layer,
  );
}

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

/*
 * Reads the image assets the layers place: each must be an image of this project. A file type
 * resvg does not read is converted to PNG first.
 */
async function placeImages(
  projectDir: string,
  outDir: string,
  layers: readonly DesignLayer[],
): Promise<Map<string, PlacedImage>> {
  const images = new Map<string, PlacedImage>();
  for (const layer of layers) {
    if (layer.type !== 'image' || images.has(layer.image)) continue;
    const record = findAsset(projectDir, layer.image);
    if (record === undefined || record.type !== 'image') {
      throw new ToolFailure(
        `the design places ${layer.image}, which is ${record === undefined ? 'not an asset of this project' : `${record.type}, not an image`}`,
        'name image assets only (mycs asset add <file> brings a file in)',
      );
    }
    let file = join(projectDir, record.path);
    let mime = MIME[extname(file).toLowerCase()];
    if (mime === undefined) {
      const png = join(outDir, `${record.id}.png`);
      await runMedia('ffmpeg', ['-v', 'error', '-i', file, '-frames:v', '1', '-update', '1', png]);
      file = png;
      mime = 'image/png';
    }
    const size = await imageSize(file);
    images.set(layer.image, {
      href: `data:${mime};base64,${readFileSync(file).toString('base64')}`,
      ...size,
    });
  }
  return images;
}

/**
 * The contrast thresholds after the settings overrides (`design.min_contrast`,
 * `design.min_contrast_large`).
 */
export function designThresholds(settings: LoadedSettings): {
  min_contrast: number;
  min_contrast_large: number;
} {
  return withOverrides(settings, 'design', { ...DESIGN_THRESHOLDS });
}

/*
 * The spec's path as the rights record names it: relative to the project with `/`, or its file
 * name alone for a spec outside the project, so no folder of the machine reaches a rights log.
 */
function projectPath(projectDir: string, file: string): string {
  const path = relative(projectDir, file);
  return path.startsWith('..') || isAbsolute(path) ? basename(file) : path.split(sep).join('/');
}

/**
 * `design.render`: draws a layout spec (`--spec <file>`, JSON) to a PNG with resvg and the shipped
 * IBM Plex Sans fonts, one slide of a carousel per run (`--slide`). The image assets it places
 * become parents of the output; a design of text and shapes alone is the run's own work, made
 * from the spec (`ownWorkRights`). The spec as drawn goes into the record. Checks: `size`,
 * `text_fits`, `text_in_safe` and `contrast`, measured on the rendered pixels.
 */
export const designRender: ToolRun = async (input) => {
  const given = String(input.values['spec']);
  const file = isAbsolute(given) ? given : join(input.projectDir, given);
  const spec = readSpec(file);
  const slideValue = input.values['slide'];
  const slide = typeof slideValue === 'number' ? slideValue : undefined;
  const layers = slideLayers(spec, slide);
  const named = resolveSize(spec.size);
  const canvas = { ...named, safe: spec.safe ?? named.safe };
  const images = await placeImages(input.projectDir, input.outDir, layers);
  const plan: DesignPlan = { canvas, background: spec.background, layers, images };
  const rendered = renderDesign(plan, designThresholds(input.settings));
  const out = join(input.outDir, 'design.png');
  writeFileSync(out, rendered.png);
  return {
    file: out,
    checks: rendered.checks,
    parents: [...images.keys()],
    // Text and shapes alone are the run's own work; placed images bring their own rights.
    ...(images.size === 0 ? { rights: ownWorkRights(projectPath(input.projectDir, file)) } : {}),
    settings: {
      size_name: canvas.name,
      output_size: `${canvas.width}x${canvas.height}`,
      ...(slide === undefined ? {} : { slide, slides: spec.slides?.length }),
      text_sizes: rendered.textSizes,
      spec: {
        size: spec.size,
        background: spec.background,
        ...(spec.safe === undefined ? {} : { safe: spec.safe }),
        layers,
      },
    },
  };
};
