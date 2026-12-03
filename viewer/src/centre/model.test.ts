import { describe, expect, it } from 'vitest';
import type { RunState } from '../../../src/core/pure.js';
import { orderSlots, pictureSizeOf } from './model.js';

const slots = (...names: string[]) => names.map((slot) => ({ slot }));

describe('orderSlots', () => {
  it('puts a numbered series in number order where it first shows', () => {
    const order = orderSlots(slots('cover', 'slide-2', 'slide-10', 'thumbnail', 'slide-1'));

    expect(order.map((column) => column.slot)).toEqual([
      'cover',
      'slide-1',
      'slide-2',
      'slide-10',
      'thumbnail',
    ]);
  });

  it('keeps slots without a number in the order their first take came', () => {
    const order = orderSlots(slots('story', 'post', 'square'));

    expect(order.map((column) => column.slot)).toEqual(['story', 'post', 'square']);
  });
});

describe('pictureSizeOf', () => {
  it('reads the latest size or decodes check with a WxH value', () => {
    const state = {
      checks: {
        a: { asset: 'as_1', name: 'size', value: '1080x1350' },
        b: { asset: 'as_1', name: 'duration', value: 3 },
        c: { asset: 'as_2', name: 'decodes', value: '1280x720' },
        d: { asset: 'as_3', name: 'decodes', value: true },
      },
    } as unknown as RunState;

    expect(pictureSizeOf(state, 'as_1')).toEqual({ width: 1080, height: 1350 });
    expect(pictureSizeOf(state, 'as_2')).toEqual({ width: 1280, height: 720 });
    expect(pictureSizeOf(state, 'as_3')).toBeNull();
    expect(pictureSizeOf(state, 'as_4')).toBeNull();
  });
});
