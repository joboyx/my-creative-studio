/**
 * Runs `work` on every item with at most `limit` running at once, and returns the results in the
 * order of the items (not the order they finished). Before it starts an item, `shouldStart` is
 * asked; an item it declines gets `skipped(item)` as its result, so one refusal can stop the rest
 * from starting while the running items finish. A `work` that throws rejects the whole pool once
 * the running items end.
 */
export async function runPool<T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T, index: number) => Promise<R>,
  options: { shouldStart?: () => boolean; skipped?: (item: T, index: number) => R } = {},
): Promise<R[]> {
  if (!Number.isInteger(limit) || limit < 1)
    throw new Error(`pool limit ${limit} is not 1 or more`);
  const results = new Array<R>(items.length);
  let next = 0;
  let failure: { error: unknown } | undefined;
  const lane = async (): Promise<void> => {
    while (next < items.length && failure === undefined) {
      const index = next++;
      const item = items[index] as T;
      if (options.shouldStart !== undefined && !options.shouldStart()) {
        if (options.skipped === undefined) throw new Error('a declined item needs skipped()');
        results[index] = options.skipped(item, index);
        continue;
      }
      try {
        results[index] = await work(item, index);
      } catch (error) {
        failure ??= { error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  if (failure !== undefined) throw failure.error;
  return results;
}
