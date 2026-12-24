import type { AssetRecord } from './schema/asset.js';
import type { StudioEvent } from './schema/event.js';

/**
 * The sources of a run: files the user brought in with `mycs asset add` that are no work of the
 * run (not a take of a slot, not a version). A snapshot leaves them out, since a long talk can be
 * hundreds of MB, and the page lists them apart from the results.
 */
export function sourceIds(
  events: readonly StudioEvent[],
  records: readonly AssetRecord[],
): Set<string> {
  const shown = new Set<string>();
  for (const event of events) {
    const data = event.data as { asset?: string; slot?: string };
    if (event.type === 'asset.add' && data.slot !== undefined) shown.add(data.asset!);
    if (event.type === 'version.add') shown.add(data.asset!);
  }
  return new Set(
    records
      .filter((record) => record.made.tool === 'asset.add' && !shown.has(record.id))
      .map((record) => record.id),
  );
}
