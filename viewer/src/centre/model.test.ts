import { describe, expect, it } from 'vitest';
import type { RunState } from '../../../src/core/pure.js';
import { type Column, type Take, orderSlots, pictureSizeOf, stagedTake } from './model.js';

const slots = (...names: string[]) => names.map((slot) => ({ slot }));

const take = (id: string, status: Take['status']): Take => ({
  id,
  record: undefined,
  status,
  checks: [],
  durationS: null,
  picture: null,
});

describe('stagedTake', () => {
  const columns: Column[] = [
    { slot: 'clip-1', takes: [take('as_1', 'rejected'), take('as_2', 'draft')] },
    { slot: 'clip-2', takes: [take('as_3', 'picked')] },
  ];

  it('puts the selected take on stage, with its slot and number', () => {
    expect(stagedTake(columns, 'as_2')).toMatchObject({ slot: 'clip-1', n: 2 });
  });

  it('puts the first picked take on stage until the user selects one', () => {
    expect(stagedTake(columns, null)?.take.id).toBe('as_3');
    expect(stagedTake(columns, 'as_gone')?.take.id).toBe('as_3');
  });

  it('falls back to the first take that is not rejected, then to the first', () => {
    expect(stagedTake(columns.slice(0, 1), null)?.take.id).toBe('as_2');
    expect(stagedTake([{ slot: 'x', takes: [take('as_9', 'rejected')] }], null)?.take.id).toBe(
      'as_9',
    );
    expect(stagedTake([], null)).toBeNull();
  });
});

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
