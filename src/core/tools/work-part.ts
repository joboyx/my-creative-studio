import { versionOf } from '../review.js';
import type { RunState } from '../run-state.js';
import type { AssetRecord } from '../schema/asset.js';
import type { ToolRunRequest } from './runtime.js';

/**
 * The part a tool run works on (a deliverable or a slot), from what the call says: its `part`,
 * its slot, the deliverable it makes a version of or delivers, else the part of the file it works
 * on. `records` are the asset records of the project. Undefined when none of them names one part.
 */
export function workPart(
  state: RunState,
  records: readonly AssetRecord[],
  request: Pick<ToolRunRequest, 'part' | 'slot' | 'values' | 'assets'>,
): string | undefined {
  const { deliverable } = request.values;
  const named = request.part ?? request.slot;
  if (named !== undefined) return named;
  if (typeof deliverable === 'string') return deliverable;
  const byId = new Map(records.map((record) => [record.id, record]));
  for (const input of Object.values(request.assets)) {
    const part = partOfFile(state, byId, input.id);
    if (part !== undefined) return part;
  }
  return undefined;
}

/*
 * The part of a file: its own, else the one its nearest parents share (the sound cleaned from a
 * take belongs to the part of the take). Parents of several parts, as in a montage, name none.
 */
function partOfFile(
  state: RunState,
  byId: ReadonlyMap<string, AssetRecord>,
  id: string,
): string | undefined {
  const seen = new Set([id]);
  let level = [id];
  while (level.length > 0) {
    const parts = new Set(level.flatMap((asset) => ownPart(state, asset) ?? []));
    if (parts.size > 0) return parts.size === 1 ? [...parts][0] : undefined;
    const parents = new Set(level.flatMap((asset) => byId.get(asset)?.parents ?? []));
    level = [...parents].filter((asset) => !seen.has(asset));
    for (const asset of level) seen.add(asset);
  }
  return undefined;
}

function ownPart(state: RunState, asset: string): string | undefined {
  return (
    versionOf(state, asset)?.deliverable ??
    state.deliveries.find((entry) => entry.asset === asset)?.deliverable ??
    Object.keys(state.slots).find((slot) => state.slots[slot]?.includes(asset))
  );
}
