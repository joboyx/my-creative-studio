import { describe, expect, it } from 'vitest';
import shipped from '../data/models.json' with { type: 'json' };
import { designSpec } from '../src/core/schema/design.js';
import { type ModelEntry, estimateCost, modelEntryProblems } from '../src/core/schema/models.js';
import { layoutText } from '../src/tools/design/layout.js';
import { isLargeText } from '../src/tools/design/render.js';
import { planCrop, subjectCheck, upscaleCheck } from '../src/tools/image/crop.js';
import { bytesCheck, jpegScale } from '../src/tools/image/format.js';
import { contrastRatio, luminance } from '../src/tools/image/pixels.js';
import { resolveFormat, resolveSize } from '../src/tools/image/sets.js';

/*
 * The pure parts of the image tools: crop planning, the size and format sets, the WCAG maths,
 * text layout with the shipped font, and the input-megapixel cost model.
 */

describe('planCrop', () => {
  it('scales to cover and puts a focus point on the centre of the safe area', () => {
    const plan = planCrop({ width: 2400, height: 1600 }, resolveSize('instagram.post'), {
      x: 1200,
      y: 800,
      width: 0,
      height: 0,
    });

    expect(plan).toEqual({
      scale: 0.84375,
      window: { x: 560, y: 0, width: 1280, height: 1600 },
      subject: { x: 540, y: 675, width: 0, height: 0 },
      sourceEdges: [],
    });
  });

  it('keeps the top of a subject taller than the safe area at the top of the safe area', () => {
    const plan = planCrop({ width: 2160, height: 4320 }, resolveSize('instagram.square'), {
      x: 900,
      y: 1000,
      width: 360,
      height: 2000,
    });

    // Centred, the window would start at y 920; the head-first rule puts it at 1000 - 60 / 0.5.
    expect(plan.window).toEqual({ x: 0, y: 880, width: 2160, height: 2160 });
    expect(plan.subject.y).toBe(60);
  });

  it('names the sides where the source itself cuts the subject', () => {
    const plan = planCrop({ width: 1000, height: 1000 }, resolveSize('1000x1000'), {
      x: 0,
      y: 0,
      width: 400,
      height: 1000,
    });

    expect(plan.sourceEdges).toEqual(['left', 'top', 'bottom']);
    const check = subjectCheck(plan, resolveSize('1000x1000'), 'the subject');
    expect(check).toMatchObject({ name: 'subject_in_safe', value: 3, verdict: 'fail' });
    expect(check.evidence).toBe(
      'the subject at 0,0 400x1000 px; the safe area is 50,50 900x900; the source itself cuts it at the left, top, bottom: no crop of this source keeps it in the safe area there',
    );
  });
});

describe('subjectCheck and upscaleCheck', () => {
  it('fails a subject under an avoid box even inside the safe area', () => {
    const target = resolveSize('youtube.thumbnail');
    const plan = planCrop({ width: 1280, height: 720 }, target, {
      x: 1120,
      y: 650,
      width: 40,
      height: 20,
    });

    expect(subjectCheck(plan, target, 'the focus point')).toEqual({
      name: 'subject_in_safe',
      metric: 'sides_out',
      value: 0,
      threshold: 0,
      verdict: 'fail',
      evidence:
        'the focus point at 1120,650 40x20 px; the safe area is 64,40 1152x640; under the video length badge',
    });
  });

  it('passes a downscale and fails an enlargement, rounded to 3 places', () => {
    expect(upscaleCheck(0.84375)).toEqual({
      name: 'no_upscale',
      metric: 'scale',
      value: 0.844,
      threshold: '<= 1',
      verdict: 'pass',
    });
    expect(upscaleCheck(1.5)).toMatchObject({ value: 1.5, verdict: 'fail' });
  });
});

describe('the size and format sets', () => {
  it('reads named sizes with their safe insets, and WxH with a 5% inset', () => {
    expect(resolveSize('instagram.story')).toMatchObject({
      name: 'instagram.story',
      width: 1080,
      height: 1920,
      safe: { top: 250, right: 64, bottom: 250, left: 64 },
    });
    expect(resolveSize('1200x800')).toEqual({
      name: '1200x800',
      width: 1200,
      height: 800,
      safe: { top: 40, right: 40, bottom: 40, left: 40 },
    });
    expect(() => resolveSize('0x10')).toThrow('no image size "0x10"');
  });

  it('reads named formats and bare file types', () => {
    expect(resolveFormat('youtube.jpg')).toMatchObject({
      name: 'youtube.jpg',
      format: 'jpg',
      quality: 90,
      max_kb: 2048,
    });
    expect(resolveFormat('png')).toEqual({ name: 'png', format: 'png' });
    expect(() => resolveFormat('gif')).toThrow('no image format "gif"');
  });

  it('maps JPEG quality 1 to 100 onto the ffmpeg scale 31 to 2', () => {
    expect([100, 90, 85, 50, 1].map(jpegScale)).toEqual([2, 5, 6, 17, 31]);
  });

  it('measures bytes in KB against the limit', () => {
    expect(bytesCheck(2_048_000, 2048)).toMatchObject({
      name: 'bytes',
      value: 2000,
      threshold: '<= 2048',
      verdict: 'pass',
    });
    expect(bytesCheck(3_072_000, 2048)).toMatchObject({ value: 3000, verdict: 'fail' });
  });
});

describe('WCAG contrast', () => {
  it('gives 21 for white on black and 1 for the same colour, in either order', () => {
    const white = luminance(255, 255, 255);
    const black = luminance(0, 0, 0);
    expect(white).toBe(1);
    expect(black).toBe(0);
    expect(contrastRatio(white, black)).toBe(21);
    expect(contrastRatio(black, white)).toBe(21);
    expect(contrastRatio(white, white)).toBe(1);
  });

  it('gives 4.48 for #777777 on white, just under the 4.5 line', () => {
    expect(contrastRatio(luminance(0x77, 0x77, 0x77), 1).toFixed(2)).toBe('4.48');
  });

  it('calls text large from 24 px, or 18.66 px when bold', () => {
    expect([isLargeText(24, 400), isLargeText(23, 400), isLargeText(19, 700)]).toEqual([
      true,
      false,
      true,
    ]);
    expect(isLargeText(18, 700)).toBe(false);
  });
});

/**
 * One text layer with the schema defaults filled in.
 */
function textLayer(fields: Record<string, unknown>) {
  const spec = designSpec.parse({ size: '1000x1000', layers: [{ type: 'text', ...fields }] });
  const layer = spec.layers[0];
  if (layer?.type !== 'text') throw new Error('not a text layer');
  return layer;
}

describe('layoutText with the shipped font', () => {
  const box = { x: 100, y: 100, width: 500, height: 300 };

  it('keeps a short line at its size, inside the box', () => {
    const layer = textLayer({ text: 'Hello', box, size: 80 });

    const layout = layoutText(layer, layer.text);

    expect(layout.fits).toBe(true);
    expect(layout.size).toBe(80);
    expect(layout.lines.map((line) => line.text)).toEqual(['Hello']);
    const [line] = layout.lines;
    expect(line!.inkX).toBeGreaterThanOrEqual(100);
    expect(line!.inkX + line!.inkWidth).toBeLessThanOrEqual(600);
  });

  it('wraps words greedily and auto-fits down to min_size', () => {
    const text = 'Seven simple ways to plan a better week';
    const fitted = layoutText(textLayer({ text, box, size: 120, min_size: 40 }), text);
    const fixed = layoutText(textLayer({ text, box, size: 120 }), text);

    expect(fitted.fits).toBe(true);
    expect(fitted.size).toBeLessThan(120);
    expect(fitted.size).toBeGreaterThanOrEqual(40);
    expect(fitted.lines.map((line) => line.text).join(' ')).toBe(text);
    expect(fitted.lines.length).toBeLessThanOrEqual(3);
    for (const line of fitted.lines) expect(line.inkX + line.inkWidth).toBeLessThanOrEqual(600);
    expect(fixed).toMatchObject({ fits: false, size: 120 });
  });
});

describe('the input-megapixel cost', () => {
  const fill = (shipped.models as unknown as ModelEntry[]).find(
    (entry) => entry.id === 'fal-flux-pro-fill',
  )!;

  it('prices whole megapixels of the input image, rounded up', () => {
    expect(estimateCost(fill, {}, { inputPixels: 1_000_000 })).toBe(0.05);
    expect(estimateCost(fill, {}, { inputPixels: 1_000_001 })).toBe(0.1);
    expect(() => estimateCost(fill, {})).toThrow('the cost needs the input size');
  });

  it('needs a required image input', () => {
    expect(modelEntryProblems(fill)).toEqual([]);
    const loose = {
      ...fill,
      inputs: { ...fill.inputs, image: { ...fill.inputs.image!, required: false } },
    };
    expect(modelEntryProblems(loose)).toEqual([
      'an input-megapixel cost needs a required image input',
    ]);
  });
});
