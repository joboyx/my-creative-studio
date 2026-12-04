import { describe, expect, it } from 'vitest';
import type { CaptionStyle } from '../src/core/schema/caption-plan.js';
import { CAPTION_FONT, captionSvg, layoutLine } from '../src/tools/caption-render.js';

/*
 * The drawing of one caption line: where the pill of the spoken word sits against the words
 * beside it.
 */

const FRAME = { width: 1080, height: 1920 };

const style: CaptionStyle = {
  font_family: CAPTION_FONT.family,
  font_weight: CAPTION_FONT.weight,
  font_size: 100,
  fill: '#ffffff',
  highlight: '#ffd400',
  highlight_text: '#111111',
  outline: '#111111',
  outline_width: 14,
  centre_x: 540,
  baseline_y: 1300,
};

/**
 * The left and right edge of the outer ring of the pill in a caption SVG, in pixels.
 */
function pillEdges(svg: string): { left: number; right: number } {
  const match = /<rect x="([-\d.]+)" y="[-\d.]+" width="([\d.]+)"/.exec(svg);
  expect(match).not.toBeNull();
  const left = Number(match![1]);
  return { left, right: left + Number(match![2]) };
}

describe('the caption pill', () => {
  it('keeps clear of the outline of the next and the previous word', () => {
    const words = ['Clear', 'the', 'drains'];
    const placed = layoutLine(style, words);
    const halfOutline = style.outline_width / 2;

    const first = pillEdges(captionSvg(FRAME, style, words, 0));
    expect(placed[1]!.inkX - halfOutline - first.right).toBeGreaterThanOrEqual(10);

    const middle = pillEdges(captionSvg(FRAME, style, words, 1));
    const previousEnd = placed[0]!.inkX + placed[0]!.inkWidth + halfOutline;
    expect(middle.left - previousEnd).toBeGreaterThanOrEqual(10);
    expect(placed[2]!.inkX - halfOutline - middle.right).toBeGreaterThanOrEqual(10);
  });

  it('keeps every word in place when the spoken word changes', () => {
    const words = ['Clear', 'the', 'drains'];
    const xs = (highlight: number) =>
      [...captionSvg(FRAME, style, words, highlight).matchAll(/<text x="([-\d.]+)"/g)].map(
        (match) => match[1],
      );
    expect(xs(1)).toEqual(xs(0));
    expect(xs(2)).toEqual(xs(0));
  });
});
