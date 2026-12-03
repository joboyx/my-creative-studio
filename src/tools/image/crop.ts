import { join } from 'node:path';
import type { ToolCheckResult, ToolRun } from '../../core/tools/contract.js';
import { ToolFailure } from '../../core/tools/contract.js';
import { runMedia } from '../ffmpeg.js';
import { sourceFile } from '../inputs.js';
import { round3 } from '../measure.js';
import { imageSize, notBlankCheck, opaqueBox, readPixels, sizeCheck } from './pixels.js';
import { type Box, type NamedSize, resolveSize, safeBox } from './sets.js';

/**
 * The sides of a box: left, top, right, bottom.
 */
type Side = 'left' | 'top' | 'right' | 'bottom';

/**
 * Where a crop window sits in its source and how much the source is scaled to fill the target.
 */
export interface CropPlan {
  /**
   * The factor the source is scaled by so the target is filled (cover): more than 1 enlarges.
   */
  scale: number;
  /**
   * The window of the source that becomes the target, in source pixels.
   */
  window: Box;
  /**
   * The subject (or focus point, a box of no size) in target pixels after the crop.
   */
  subject: Box;
  /**
   * The sides where the subject already touches the source edge: no crop can give it room there.
   */
  sourceEdges: Side[];
}

/**
 * Plans a cover crop of a `width`x`height` source to a target size: the source is scaled so the
 * target is filled, and the window is placed so the subject lands in the target's safe area, as
 * far as the source edges allow: centred, except that a subject taller than the safe area keeps
 * its top at the top of the safe area (a person's head matters more than the feet).
 */
export function planCrop(
  source: { width: number; height: number },
  target: NamedSize,
  subject: Box,
): CropPlan {
  const scale = Math.max(target.width / source.width, target.height / source.height);
  const width = target.width / scale;
  const height = target.height / scale;
  const safe = safeBox(target.width, target.height, target.safe);
  const clamp = (value: number, max: number) => Math.min(Math.max(value, 0), Math.max(0, max));
  const x = clamp(
    subject.x + subject.width / 2 - (safe.x + safe.width / 2) / scale,
    source.width - width,
  );
  const tall = subject.height * scale > safe.height;
  const y = clamp(
    tall
      ? subject.y - safe.y / scale
      : subject.y + subject.height / 2 - (safe.y + safe.height / 2) / scale,
    source.height - height,
  );
  const sourceEdges: Side[] = [];
  if (subject.width > 0 || subject.height > 0) {
    if (subject.x <= 1) sourceEdges.push('left');
    if (subject.y <= 1) sourceEdges.push('top');
    if (subject.x + subject.width >= source.width - 1) sourceEdges.push('right');
    if (subject.y + subject.height >= source.height - 1) sourceEdges.push('bottom');
  }
  return {
    scale,
    window: { x, y, width, height },
    subject: {
      x: (subject.x - x) * scale,
      y: (subject.y - y) * scale,
      width: subject.width * scale,
      height: subject.height * scale,
    },
    sourceEdges,
  };
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/**
 * The `subject_in_safe` check: the subject (or focus point) lies inside the safe area of the
 * target and under none of the boxes the platform draws over. The value is the number of sides
 * where it leaves the safe area; the evidence says which of them the source itself cuts, where
 * no crop of this source can help. One pixel of rounding is allowed.
 */
export function subjectCheck(plan: CropPlan, target: NamedSize, what: string): ToolCheckResult {
  const safe = safeBox(target.width, target.height, target.safe);
  const s = plan.subject;
  const out: Side[] = [];
  if (s.x < safe.x - 1) out.push('left');
  if (s.y < safe.y - 1) out.push('top');
  if (s.x + s.width > safe.x + safe.width + 1) out.push('right');
  if (s.y + s.height > safe.y + safe.height + 1) out.push('bottom');
  const covered = (target.avoid ?? []).filter((box) => overlaps(s, box));
  const box = `${Math.round(s.x)},${Math.round(s.y)} ${Math.round(s.width)}x${Math.round(s.height)}`;
  const sourceCut = out.filter((side) => plan.sourceEdges.includes(side));
  const cropCut = out.filter((side) => !plan.sourceEdges.includes(side));
  return {
    name: 'subject_in_safe',
    metric: 'sides_out',
    value: out.length,
    threshold: 0,
    verdict: out.length === 0 && covered.length === 0 ? 'pass' : 'fail',
    evidence: [
      `${what} at ${box} px; the safe area is ${safe.x},${safe.y} ${safe.width}x${safe.height}`,
      ...(cropCut.length === 0
        ? []
        : [`the crop puts it out of the safe area at the ${cropCut.join(', ')}`]),
      ...(sourceCut.length === 0
        ? []
        : [
            `the source itself cuts it at the ${sourceCut.join(', ')}: no crop of this source keeps it in the safe area there`,
          ]),
      ...covered.map((entry) => `under ${entry.why}`),
    ].join('; '),
  };
}

/**
 * The `no_upscale` check: the source is not enlarged to fill the target (an enlarged crop gets
 * soft). The value is the scale factor.
 */
export function upscaleCheck(scale: number): ToolCheckResult {
  const value = round3(scale);
  return {
    name: 'no_upscale',
    metric: 'scale',
    value,
    threshold: '<= 1',
    verdict: scale <= 1.0001 ? 'pass' : 'fail',
    ...(scale > 1.0001
      ? { evidence: 'the source is smaller than the target: run image.upscale on it first' }
      : {}),
  };
}

/*
 * The subject of a crop in source pixels: the opaque box of a cutout (scaled to the source when
 * the sizes differ), a focus point given as x,y fractions, or the centre of the source.
 */
async function subjectBox(
  input: Parameters<ToolRun>[0],
  source: { width: number; height: number },
): Promise<{ box: Box; what: string }> {
  const cutout = input.assets['subject'];
  const focus = input.values['focus'];
  if (cutout !== undefined && focus !== undefined) {
    throw new ToolFailure('pass --subject or --focus, not both', 'leave one out');
  }
  if (cutout !== undefined) {
    const pixels = await readPixels(cutout.file, 1024);
    const box = opaqueBox(pixels);
    if (box === undefined) {
      throw new ToolFailure(
        `the subject ${cutout.record.id} has no opaque pixel`,
        'pass a cutout (image.cutout) with the subject in it',
      );
    }
    const sx = source.width / pixels.width;
    const sy = source.height / pixels.height;
    return {
      box: { x: box.x * sx, y: box.y * sy, width: box.width * sx, height: box.height * sy },
      what: `the subject of ${cutout.record.id}`,
    };
  }
  if (focus !== undefined) {
    const match = /^(0(?:\.\d+)?|1(?:\.0+)?),(0(?:\.\d+)?|1(?:\.0+)?)$/.exec(String(focus));
    if (match === null) {
      throw new ToolFailure(
        `--focus ${String(focus)} is not x,y fractions`,
        'pass the point to keep as fractions of the width and height, such as --focus 0.4,0.35',
      );
    }
    return {
      box: {
        x: Number(match[1]) * source.width,
        y: Number(match[2]) * source.height,
        width: 0,
        height: 0,
      },
      what: 'the focus point',
    };
  }
  return {
    box: { x: source.width / 2, y: source.height / 2, width: 0, height: 0 },
    what: 'the centre',
  };
}

/**
 * `image.crop`: one member of a crop set. It scales the source to fill a named size
 * (`instagram.post`) or `WxH`, places the window so the subject (`--subject <cutout>`) or the
 * focus point (`--focus x,y`) sits in the target's safe area, and writes an RGBA PNG. Checks:
 * `size`, `subject_in_safe`, `no_upscale` and `not_blank`.
 */
export const imageCrop: ToolRun = async (input) => {
  const file = sourceFile(input);
  const source = input.assets['source'];
  if (source !== undefined && source.record.type !== 'image') {
    throw new ToolFailure(
      `${source.record.id} is ${source.record.type}, not an image`,
      'pass the asset_id of an image',
    );
  }
  const target = resolveSize(String(input.values['size']));
  const size = await imageSize(file);
  const { box, what } = await subjectBox(input, size);
  const plan = planCrop(size, target, box);
  const scaledW = Math.max(target.width, Math.round(size.width * plan.scale));
  const scaledH = Math.max(target.height, Math.round(size.height * plan.scale));
  const x = Math.min(Math.round(plan.window.x * plan.scale), scaledW - target.width);
  const y = Math.min(Math.round(plan.window.y * plan.scale), scaledH - target.height);
  const out = join(input.outDir, 'crop.png');
  await runMedia('ffmpeg', [
    ...['-v', 'error', '-i', file, '-frames:v', '1'],
    '-vf',
    `scale=${scaledW}:${scaledH}:flags=lanczos+accurate_rnd+full_chroma_int,crop=${target.width}:${target.height}:${x}:${y},format=rgba`,
    ...['-update', '1', out],
  ]);
  const made = await imageSize(out);
  const pixels = await readPixels(out, 512);
  return {
    file: out,
    checks: [
      sizeCheck(made, target),
      subjectCheck(plan, target, what),
      upscaleCheck(plan.scale),
      notBlankCheck(pixels),
    ],
    settings: {
      size_name: target.name,
      output_size: `${made.width}x${made.height}`,
      window: {
        x: Math.round(plan.window.x),
        y: Math.round(plan.window.y),
        width: Math.round(plan.window.width),
        height: Math.round(plan.window.height),
      },
    },
  };
};
