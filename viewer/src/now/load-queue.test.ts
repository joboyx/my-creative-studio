import { expect, it } from 'vitest';
import { MOST_AT_ONCE, queueLoad } from './load-queue.js';

it('runs a few loads at once, the next when one ends, and none that gave up', () => {
  const started: number[] = [];
  const ends = Array.from({ length: MOST_AT_ONCE + 3 }, (_, n) => queueLoad(() => started.push(n)));
  const first = Array.from({ length: MOST_AT_ONCE }, (_, n) => n);
  expect(started).toEqual(first);
  // The first one that waits leaves the page before its turn.
  ends[MOST_AT_ONCE]!();
  ends[0]!();
  ends[0]!();
  expect(started).toEqual([...first, MOST_AT_ONCE + 1]);
  for (const end of ends) end();
  expect(started).toHaveLength(MOST_AT_ONCE + 2);
});
