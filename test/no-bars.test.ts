import { describe, expect, it } from 'vitest';
import { barsCheck } from '../src/tools/measure.js';
import { parseCropdetect } from '../src/tools/picture.js';
import { socialThresholds } from '../src/tools/profile.js';

/*
 * The no_bars check of video.cut on picture areas given here; the cut itself (which crops the
 * bands away, so its clips pass) is proven through the CLI in clip-tools.test.ts.
 */

const limits = socialThresholds({ checks: {} } as Parameters<typeof socialThresholds>[0]);
const FRAME = { width: 1080, height: 1920 };

describe('the no_bars check', () => {
  it('fails a clip with a black band thicker than 1% of the frame', () => {
    const picture = parseCropdetect('[Parsed_cropdetect_0] x1:0 x2:1079 crop=1080:1720:0:100');

    expect(barsCheck(picture, FRAME, limits)).toEqual({
      name: 'no_bars',
      metric: 'fraction',
      value: 0.052,
      threshold: 0.01,
      verdict: 'fail',
      evidence: 'black bands top 100, bottom 100, left 0, right 0 px of 1080x1920',
    });
  });

  it('passes a band of at most 1% and does not run when every frame is black', () => {
    const thin = { x: 10, y: 0, width: 1060, height: 1920 };
    const black = parseCropdetect('crop=-1078:-1918:1080:1920');

    expect(barsCheck(thin, FRAME, limits)).toMatchObject({ value: 0.009, verdict: 'pass' });
    expect(barsCheck(black, FRAME, limits)).toEqual({
      name: 'no_bars',
      verdict: 'not_run',
      evidence: 'every sampled frame is black',
    });
  });
});
