import { statSync } from 'node:fs';
import { join } from 'node:path';
import type { ToolCheckResult, ToolRun } from '../../core/tools/contract.js';
import { ToolFailure } from '../../core/tools/contract.js';
import { runMedia } from '../ffmpeg.js';
import { sourceFile } from '../inputs.js';
import { imageSize, notBlankCheck, readPixels, sizeCheck } from './pixels.js';
import { type ImageFormat, resolveFormat } from './sets.js';

/**
 * The lowest quality `image.format` steps down to while a file is over `--max-kb`.
 */
export const MIN_QUALITY = 50;

/**
 * The ffmpeg JPEG scale (`-q:v`, 2 best to 31 worst) for a quality of 1 to 100.
 */
export function jpegScale(quality: number): number {
  return Math.round(2 + ((100 - quality) * 29) / 99);
}

let webpEncoder: boolean | undefined;

async function hasWebp(): Promise<boolean> {
  webpEncoder ??= (await runMedia('ffmpeg', ['-hide_banner', '-encoders'])).stdout.includes(
    'libwebp',
  );
  return webpEncoder;
}

/*
 * The ffmpeg arguments that write one image file of a format. A JPEG has no alpha: the picture is
 * laid on the background colour first.
 */
function encodeArgs(
  file: string,
  out: string,
  format: ImageFormat,
  quality: number,
  size: { width: number; height: number },
  background: string,
): string[] {
  const input = ['-v', 'error', '-i', file];
  if (format === 'png')
    return [...input, '-frames:v', '1', '-vf', 'format=rgba', '-update', '1', out];
  if (format === 'webp') {
    return [
      ...input,
      '-frames:v',
      '1',
      '-c:v',
      'libwebp',
      '-quality',
      String(quality),
      '-pix_fmt',
      'yuva420p',
      '-update',
      '1',
      out,
    ];
  }
  return [
    ...input,
    ...['-f', 'lavfi', '-i', `color=c=${background}:s=${size.width}x${size.height}`],
    ...['-filter_complex', '[1:v][0:v]overlay=format=auto:shortest=1,format=yuvj420p'],
    ...['-frames:v', '1', '-q:v', String(jpegScale(quality)), '-update', '1', out],
  ];
}

/**
 * The `bytes` check: the file is no larger than the limit, in kB (1024 bytes). With no limit it
 * passes and records the size.
 */
export function bytesCheck(bytes: number, maxKb: number | undefined): ToolCheckResult {
  const kb = Math.round((bytes / 1024) * 10) / 10;
  if (maxKb === undefined) {
    return {
      name: 'bytes',
      metric: 'kB',
      value: kb,
      verdict: 'pass',
      evidence: 'no size limit was asked',
    };
  }
  return {
    name: 'bytes',
    metric: 'kB',
    value: kb,
    threshold: `<= ${maxKb}`,
    verdict: kb <= maxKb ? 'pass' : 'fail',
  };
}

/**
 * `image.format`: one member of a format set. It writes the source as PNG, JPEG or WebP (a named
 * format such as `web.jpg`, or a bare type), at a quality of 1 to 100, and steps the quality down
 * (to `MIN_QUALITY`) while the file is over `--max-kb`. A JPEG is laid on `--background`. Checks:
 * `size` (the source size), `bytes` and `not_blank`.
 */
export const imageFormat: ToolRun = async (input) => {
  const file = sourceFile(input);
  const named = resolveFormat(String(input.values['format']));
  const given = input.values['quality'];
  const quality = typeof given === 'number' ? given : (named.quality ?? 90);
  if (!Number.isInteger(quality) || quality < 1 || quality > 100) {
    throw new ToolFailure(
      `--quality ${quality} is not a whole number from 1 to 100`,
      'pass --quality 1 to 100',
    );
  }
  const limit = input.values['max_kb'];
  const maxKb = typeof limit === 'number' ? limit : named.max_kb;
  const background = String(input.values['background']);
  if (!/^#[0-9a-fA-F]{6}$/.test(background)) {
    throw new ToolFailure(
      `--background ${background} is not a #rrggbb colour`,
      'pass a colour such as #ffffff',
    );
  }
  if (named.format === 'webp' && !(await hasWebp())) {
    throw new ToolFailure(
      'this ffmpeg has no WebP encoder (libwebp)',
      'install an ffmpeg build with libwebp, or write jpg or png',
    );
  }
  const size = await imageSize(file);
  const out = join(input.outDir, `image.${named.format}`);
  let used = quality;
  for (;;) {
    await runMedia('ffmpeg', [
      '-y',
      ...encodeArgs(file, out, named.format, used, size, background),
    ]);
    const over = maxKb !== undefined && statSync(out).size > maxKb * 1024;
    if (!over || named.format === 'png' || used - 5 < MIN_QUALITY) break;
    used -= 5;
  }
  const made = await imageSize(out);
  const pixels = await readPixels(out, 512);
  return {
    file: out,
    checks: [sizeCheck(made, size), bytesCheck(statSync(out).size, maxKb), notBlankCheck(pixels)],
    settings: {
      format_name: named.name,
      format: named.format,
      ...(named.format === 'png' ? {} : { quality_used: used }),
      ...(maxKb === undefined ? {} : { max_kb: maxKb }),
    },
  };
};
