import { fold } from './projection.js';
import { type RunState, currentDeliveries } from './run-state.js';
import type { AssetRecord } from './schema/asset.js';
import type { EventOf, Size, Stage, StudioEvent } from './schema/event.js';

/**
 * The library view: one entry per run of every project the studio home knows, with what the
 * library page and `mycs library list` filter on. Computed from each project's logs only.
 * Browser-safe: `pure.ts` exports it.
 *
 * @module
 */

/**
 * Where a run is: waiting on the user at a gate, active, paused, stopped or ended.
 */
export const LIBRARY_STATES = ['waiting', 'active', 'paused', 'stopped', 'ended'] as const;

/**
 * Where a run is.
 */
export type LibraryState = (typeof LIBRARY_STATES)[number];

/**
 * One file of a run that a new run can reuse: a delivered file, a version, or a picked take.
 */
export interface LibraryAsset {
  /**
   * The asset id in its project.
   */
  id: string;
  /**
   * The file path relative to its project folder.
   */
  path: string;
  /**
   * The media type.
   */
  type: AssetRecord['type'];
  /**
   * Why it is listed: `delivered`, `version` (the latest of a deliverable) or `picked`. A poster
   * can also be a `take`: the newest take of a slot, when the run has nothing else to show.
   */
  role: 'delivered' | 'version' | 'picked' | 'take';
  /**
   * The deliverable or slot it belongs to, when it has one.
   */
  label: string | null;
  /**
   * Its rights record.
   */
  rights: AssetRecord['rights'];
}

/**
 * One run in the library.
 */
export interface LibraryRun {
  /**
   * The project: a key that names it in page addresses (no local path) and its folder name.
   */
  project: { key: string; name: string };
  /**
   * The run id.
   */
  run: string;
  /**
   * The run title.
   */
  title: string | null;
  /**
   * The workflow, or null.
   */
  workflow: string | null;
  /**
   * The job size.
   */
  size: Size | null;
  /**
   * Where the run is.
   */
  state: LibraryState;
  /**
   * The current stage.
   */
  stage: Stage | null;
  /**
   * When the run started.
   */
  started_at: string;
  /**
   * When the run ended or stopped, or null.
   */
  ended_at: string | null;
  /**
   * True when a delivered file is AI-made, or, with nothing delivered, any file the run kept.
   */
  ai_made: boolean;
  /**
   * The settled spend in US dollars.
   */
  settled_usd: number;
  /**
   * The number of delivered files.
   */
  delivered: number;
  /**
   * The file that stands for the run on its card: the first delivered image, else the first
   * delivered video, else the latest version or picked take, else the newest take of any slot
   * that is not rejected (images and videos only); null when the run made none of these.
   */
  poster: LibraryAsset | null;
  /**
   * The files a new run can reuse.
   */
  assets: LibraryAsset[];
}

function stateOf(state: RunState): LibraryState {
  if (state.ended) return 'ended';
  if (state.stopped) return 'stopped';
  if (state.openGates.length > 0) return 'waiting';
  return state.paused ? 'paused' : 'active';
}

function reusable(state: RunState, byId: Map<string, AssetRecord>): LibraryAsset[] {
  const rejected = new Set(state.rejected);
  const listed = new Map<string, LibraryAsset>();
  const add = (id: string, role: LibraryAsset['role'], label: string | null) => {
    const record = byId.get(id);
    if (record === undefined || rejected.has(id) || listed.has(id)) return;
    listed.set(id, {
      id,
      path: record.path,
      type: record.type,
      role,
      label,
      rights: record.rights,
    });
  };
  // A file that a later version replaced is not delivered any more.
  for (const entry of currentDeliveries(state)) add(entry.asset, 'delivered', entry.deliverable);
  for (const [deliverable, list] of Object.entries(state.versions)) {
    const latest = list.at(-1);
    if (latest !== undefined) add(latest.asset, 'version', deliverable);
  }
  const slotOf = new Map(
    Object.entries(state.slots).flatMap(([slot, ids]) => ids.map((id) => [id, slot] as const)),
  );
  for (const id of state.picked) add(id, 'picked', slotOf.get(id) ?? null);
  return [...listed.values()];
}

const SHOWN = new Set<AssetRecord['type']>(['image', 'video']);

// The newest take of any slot that is an image or a video and is not rejected, in the order
// the run added them.
function newestTake(
  own: readonly StudioEvent[],
  state: RunState,
  byId: Map<string, AssetRecord>,
): LibraryAsset | null {
  const rejected = new Set(state.rejected);
  for (const event of [...own].reverse()) {
    if (event.type !== 'asset.add') continue;
    const { asset, slot } = (event as EventOf<'asset.add'>).data;
    const record = byId.get(asset);
    if (slot === undefined || record === undefined || rejected.has(asset)) continue;
    if (!SHOWN.has(record.type)) continue;
    return {
      id: asset,
      path: record.path,
      type: record.type,
      role: 'take',
      label: slot,
      rights: record.rights,
    };
  }
  return null;
}

function posterOf(assets: readonly LibraryAsset[]): LibraryAsset | null {
  const delivered = assets.filter((asset) => asset.role === 'delivered');
  return (
    delivered.find((asset) => asset.type === 'image') ??
    delivered.find((asset) => asset.type === 'video') ??
    assets.find((asset) => SHOWN.has(asset.type)) ??
    null
  );
}

/**
 * The library entries of one project, newest run first.
 */
export function libraryRuns(
  events: readonly StudioEvent[],
  assets: readonly AssetRecord[],
  project: { key: string; name: string },
): LibraryRun[] {
  const byId = new Map(assets.map((asset) => [asset.id, asset]));
  const starts = events.filter((event) => event.type === 'run.start');
  return starts
    .map((start): LibraryRun => {
      const state = fold(events, start.run);
      const own = events.filter((event) => event.run === start.run);
      const close = own.findLast((event) => event.type === 'run.end' || event.type === 'run.stop');
      const kept = reusable(state, byId);
      const delivered = kept.filter((asset) => asset.role === 'delivered');
      const judged = delivered.length > 0 ? delivered : kept;
      return {
        project,
        run: start.run,
        title: state.title,
        workflow: state.workflow,
        size: state.size,
        state: stateOf(state),
        stage: state.stage,
        started_at: start.at,
        ended_at: state.ended || state.stopped ? (close?.at ?? null) : null,
        ai_made: judged.some((asset) => asset.rights.ai_made),
        settled_usd: state.spend.settledUsd,
        delivered: currentDeliveries(state).length,
        poster: posterOf(kept) ?? newestTake(own, state, byId),
        assets: kept,
      };
    })
    .reverse();
}

/**
 * What the library list keeps. Every field left out keeps every run.
 */
export interface LibraryFilter {
  /**
   * Words that must all appear in the title, workflow, project name, run id or a file label,
   * case-insensitive.
   */
  text?: string;
  /**
   * The workflow name.
   */
  workflow?: string;
  /**
   * Where the run is.
   */
  state?: LibraryState;
  /**
   * The first day (`YYYY-MM-DD`, UTC) a run may have started.
   */
  since?: string;
  /**
   * The last day (`YYYY-MM-DD`, UTC) a run may have started.
   */
  until?: string;
  /**
   * True keeps AI-made runs only, false keeps the others only.
   */
  ai_made?: boolean;
}

/**
 * Keeps the runs that match every field of the filter, newest first.
 */
export function filterLibrary(runs: readonly LibraryRun[], filter: LibraryFilter): LibraryRun[] {
  const words = (filter.text ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  return runs
    .filter((entry) => {
      const day = entry.started_at.slice(0, 10);
      if (filter.workflow !== undefined && entry.workflow !== filter.workflow) return false;
      if (filter.state !== undefined && entry.state !== filter.state) return false;
      if (filter.since !== undefined && day < filter.since) return false;
      if (filter.until !== undefined && day > filter.until) return false;
      if (filter.ai_made !== undefined && entry.ai_made !== filter.ai_made) return false;
      if (words.length === 0) return true;
      const haystack = [
        entry.title ?? '',
        entry.workflow ?? '',
        entry.project.name,
        entry.run,
        ...entry.assets.map((asset) => asset.label ?? ''),
      ]
        .join(' ')
        .toLowerCase();
      return words.every((word) => haystack.includes(word));
    })
    .sort((a, b) => b.started_at.localeCompare(a.started_at));
}
