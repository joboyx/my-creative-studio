import type { ToolCheckResult } from '../../core/tools/contract.js';
import { ToolFailure } from '../../core/tools/contract.js';
import { probeMedia, runMediaBytes } from '../ffmpeg.js';
import { round3 } from '../measure.js';

/**
 * The pixels of an image as straight (not premultiplied) RGBA bytes, 4 per pixel, row by row.
 */
export interface Pixels {
  /**
   * The width in pixels.
   */
  width: number;
  /**
   * The height in pixels.
   */
  height: number;
  /**
   * The RGBA bytes.
   */
  data: Uint8Array;
}

/**
 * The size of the image in a file, read with ffprobe. Throws a ToolFailure when the file holds
 * no picture.
 */
export async function imageSize(file: string): Promise<{ width: number; height: number }> {
  const info = await probeMedia(file);
  if (info.video === undefined || info.video.width <= 0 || info.video.height <= 0) {
    throw new ToolFailure(
      'the file holds no picture ffmpeg can read',
      'pass the asset_id of an image (PNG, JPEG or WebP)',
    );
  }
  return { width: info.video.width, height: info.video.height };
}

/**
 * Decodes the first picture of a file to RGBA with ffmpeg. With `maxSide`, the picture is first
 * scaled down (keeping its aspect) so its longer side is at most that many pixels: enough for the
 * statistics of a check, at a fraction of the memory.
 */
export async function readPixels(file: string, maxSide?: number): Promise<Pixels> {
  const full = await imageSize(file);
  const factor =
    maxSide === undefined ? 1 : Math.min(1, maxSide / Math.max(full.width, full.height));
  const width = Math.max(1, Math.round(full.width * factor));
  const height = Math.max(1, Math.round(full.height * factor));
  const { stdout } = await runMediaBytes('ffmpeg', [
    ...['-v', 'error', '-i', file, '-frames:v', '1'],
    ...['-vf', `scale=${width}:${height}:flags=area,format=rgba`],
    ...['-f', 'rawvideo', '-pix_fmt', 'rgba', '-'],
  ]);
  if (stdout.length !== width * height * 4) {
    throw new ToolFailure(
      `ffmpeg decoded ${stdout.length} bytes for a ${width}x${height} picture`,
      'check that the file is a single image',
    );
  }
  return { width, height, data: new Uint8Array(stdout) };
}

/**
 * The relative luminance of an sRGB colour (bytes 0 to 255), as WCAG 2 defines it.
 */
export function luminance(r: number, g: number, b: number): number {
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/**
 * The WCAG 2 contrast ratio of two relative luminances: 1 (same) to 21 (black on white).
 */
export function contrastRatio(a: number, b: number): number {
  const [light, dark] = a >= b ? [a, b] : [b, a];
  return (light + 0.05) / (dark + 0.05);
}

/**
 * The `size` check of an image: its width and height against the asked ones.
 */
export function sizeCheck(
  made: { width: number; height: number },
  asked: { width: number; height: number },
): ToolCheckResult {
  const value = `${made.width}x${made.height}`;
  const threshold = `${asked.width}x${asked.height}`;
  return {
    name: 'size',
    metric: 'pixels',
    value,
    threshold,
    verdict: value === threshold ? 'pass' : 'fail',
  };
}

/**
 * The share of opaque pixels under which, or over 1 minus which, a cutout fails `alpha`: no
 * subject was found, or no background was removed.
 */
export const ALPHA_MIN_SHARE = 0.01;

/**
 * The spread of luma (0 to 1) under which a picture counts as blank: one flat colour, such as a
 * black frame a failed model returns.
 */
export const BLANK_LUMA_SPREAD = 0.02;

/**
 * The `not_blank` check: the visible pixels are not one flat colour (a black or empty frame).
 * The value is the standard deviation of their luma, 0 to 1.
 */
export function notBlankCheck(pixels: Pixels): ToolCheckResult {
  let count = 0;
  let sum = 0;
  let squares = 0;
  const { data } = pixels;
  for (let i = 0; i < data.length; i += 4) {
    if ((data[i + 3] ?? 0) < 128) continue;
    const luma = luminance(data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0);
    count += 1;
    sum += luma;
    squares += luma * luma;
  }
  if (count === 0) {
    return { name: 'not_blank', verdict: 'fail', evidence: 'every pixel is transparent' };
  }
  const mean = sum / count;
  const spread = round3(Math.sqrt(Math.max(0, squares / count - mean * mean)));
  return {
    name: 'not_blank',
    metric: 'luma_sd',
    value: spread,
    threshold: `> ${BLANK_LUMA_SPREAD}`,
    verdict: spread > BLANK_LUMA_SPREAD ? 'pass' : 'fail',
    evidence: `mean luma ${round3(mean)} over ${count} visible pixels`,
  };
}

/**
 * The `alpha` check of a cutout: some pixels are opaque (the subject) and some transparent (the
 * removed background), each at least `ALPHA_MIN_SHARE` of the picture. The value is the opaque
 * share.
 */
export function alphaCheck(pixels: Pixels): ToolCheckResult {
  const total = pixels.width * pixels.height;
  let opaque = 0;
  let clear = 0;
  for (let i = 3; i < pixels.data.length; i += 4) {
    const alpha = pixels.data[i] ?? 0;
    if (alpha >= 128) opaque += 1;
    if (alpha < 16) clear += 1;
  }
  const share = round3(opaque / total);
  const clearShare = round3(clear / total);
  const ok = share >= ALPHA_MIN_SHARE && clearShare >= ALPHA_MIN_SHARE;
  return {
    name: 'alpha',
    metric: 'opaque_share',
    value: share,
    threshold: `${ALPHA_MIN_SHARE} to ${1 - ALPHA_MIN_SHARE}`,
    verdict: ok ? 'pass' : 'fail',
    evidence: `${Math.round(share * 100)}% opaque, ${Math.round(clearShare * 100)}% transparent`,
  };
}

/**
 * The box around the opaque pixels (alpha 128 or more), in pixels, or undefined when there are
 * none: the subject of a cutout.
 */
export function opaqueBox(
  pixels: Pixels,
): { x: number; y: number; width: number; height: number } | undefined {
  let left = pixels.width;
  let top = pixels.height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < pixels.height; y++) {
    for (let x = 0; x < pixels.width; x++) {
      if ((pixels.data[(y * pixels.width + x) * 4 + 3] ?? 0) < 128) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  if (right < 0) return undefined;
  return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}
