import {
  type AssetRecord,
  type AssetStatus,
  type CheckResult,
  type DocState,
  type KnownEvent,
  type RunState,
  SETTLE_BASIS_TEXT,
  type Stage,
  type StudioEvent,
  deliverablesInPlanOrder,
  deliveryBlockers,
  deliveryFilePath,
  servedPlatforms,
  isKnownEvent,
  usdText,
} from '../../../src/core/pure.js';
import { mediaPrefix } from '../data/mode.js';

/**
 * The cost rows of a take for the details pane: what it cost, and for a paid call (`made.call`)
 * where the amount comes from and what was reserved for it, read from the spend log.
 */
export function costRows(record: AssetRecord, state: RunState): [string, string][] {
  const call = record.made.call === undefined ? undefined : state.spend.byCall[record.made.call];
  if (call === undefined) return [['Cost', usdText(record.cost_usd)]];
  const basis = call.basis === undefined ? '' : ` · ${SETTLE_BASIS_TEXT[call.basis]}`;
  const cost =
    call.settledUsd === null
      ? `not settled (${call.state})`
      : `${usdText(call.settledUsd)}${basis}`;
  return [
    ['Cost', cost],
    ['Reserved', usdText(call.reservedUsd)],
  ];
}

/**
 * One item of a stage document, in the order the run wrote it: a `say` line of the agent, or a
 * composed block (its latest version).
 */
export type DocItem =
  | { kind: 'say'; id: string; text: string; why: string | undefined }
  | { kind: 'block'; doc: DocState };

/*
 * The known events written while the run was in one stage: the stage of the latest
 * `stage.enter` before the event, or W0 before the first one. With no stage, every known event
 * of the run except the stage changes.
 */
function* inStage(events: readonly StudioEvent[], stage: Stage | null): Generator<KnownEvent> {
  let current: Stage = 'W0';
  for (const event of events) {
    if (!isKnownEvent(event)) continue;
    if (event.type === 'stage.enter') current = event.data.stage;
    else if (stage === null || current === stage) yield event;
  }
}

/**
 * An image made from an asset (such as the contact sheet of a take), when one exists.
 */
export function framesOf(id: string, assets: readonly AssetRecord[]): AssetRecord | undefined {
  return assets.find((asset) => asset.type === 'image' && asset.parents.includes(id));
}

/*
 * The checks on one asset, oldest first.
 */
function checksOn(state: RunState, asset: string): CheckResult[] {
  return Object.values(state.checks).filter((check) => check.asset === asset);
}

/**
 * The length of an asset in seconds from its latest `duration` check, or null when none was
 * measured.
 */
export function durationOf(state: RunState, asset: string): number | null {
  return durationIn(checksOn(state, asset));
}

/**
 * The length in seconds that the checks of one asset measured (see `durationOf`).
 */
export function durationIn(checks: readonly CheckResult[]): number | null {
  const value = checks.findLast((check) => check.name === 'duration')?.value;
  return typeof value === 'number' ? value : null;
}

/**
 * The picture size of an asset from its latest measured `size` or `decodes` check whose value is
 * `<width>x<height>`, or null when none was measured.
 */
export function pictureSizeOf(
  state: RunState,
  asset: string,
): { width: number; height: number } | null {
  return pictureSizeIn(checksOn(state, asset));
}

/**
 * The picture size that the checks of one asset measured (see `pictureSizeOf`).
 */
export function pictureSizeIn(
  checks: readonly CheckResult[],
): { width: number; height: number } | null {
  const value = checks.findLast(
    (check) =>
      (check.name === 'size' || check.name === 'decodes') &&
      typeof check.value === 'string' &&
      /^\d+x\d+$/.test(check.value),
  )?.value;
  if (typeof value !== 'string') return null;
  const [width, height] = value.split('x').map(Number);
  return width !== undefined && height !== undefined && width > 0 && height > 0
    ? { width, height }
    : null;
}

/**
 * The page URL of a video that opens on a frame from the middle of the clip (a media fragment,
 * `#t=<s>`), so the player shows the clip itself, at its own size, before it plays. With no
 * measured length the browser shows the first frame.
 */
export function videoUrl(record: AssetRecord, durationS: number | null): string {
  return durationS === null || durationS <= 0
    ? mediaUrl(record)
    : `${mediaUrl(record)}#t=${Number((durationS / 2).toFixed(2))}`;
}

/**
 * The document of a stage: its `say` lines and its blocks in the order they were written. A
 * block shows once, where it was first written in the stage, with its latest version.
 */
export function docItems(state: RunState, events: readonly StudioEvent[], stage: Stage) {
  const items: DocItem[] = [];
  const placed = new Set<string>();
  for (const event of inStage(events, stage)) {
    if (event.type === 'say') {
      items.push({ kind: 'say', id: event.id, text: event.data.text, why: event.data.why });
    } else if (event.type === 'doc.put' && !placed.has(event.data.id)) {
      placed.add(event.data.id);
      const doc = state.docs[event.data.id];
      if (doc !== undefined) items.push({ kind: 'block', doc });
    }
  }
  return items;
}

/**
 * One take on the batch board.
 */
export interface Take {
  /**
   * The asset id.
   */
  id: string;
  /**
   * The asset record, or undefined while the stream has not sent it yet.
   */
  record: AssetRecord | undefined;
  /**
   * Draft, picked or rejected.
   */
  status: AssetStatus;
  /**
   * The latest result of each check on the take.
   */
  checks: CheckResult[];
  /**
   * The length in seconds from its `duration` check, or null when none was measured.
   */
  durationS: number | null;
  /**
   * The picture size from its `size` or `decodes` check, or null when none was measured; an
   * image tile takes its aspect from it.
   */
  picture: { width: number; height: number } | null;
}

/**
 * The takes of one slot (a shot or an output).
 */
export interface Column {
  /**
   * The slot name.
   */
  slot: string;
  /**
   * The takes in the order they were added.
   */
  takes: Take[];
}

/**
 * The batch board: one column per slot, with the takes added to it in one stage, or in the
 * whole run when `stage` is null (a review stage judges takes that production made).
 */
export function boardColumns(
  state: RunState,
  events: readonly StudioEvent[],
  assets: readonly AssetRecord[],
  stage: Stage | null,
): Column[] {
  const checks = Object.values(state.checks);
  const columns = new Map<string, Take[]>();
  for (const event of inStage(events, stage)) {
    if (event.type !== 'asset.add' || event.data.slot === undefined) continue;
    const id = event.data.asset;
    const takes = columns.get(event.data.slot) ?? [];
    takes.push({
      id,
      record: assets.find((asset) => asset.id === id),
      status: state.assets[id] ?? 'draft',
      checks: checks.filter((check) => check.asset === id),
      durationS: durationOf(state, id),
      picture: pictureSizeOf(state, id),
    });
    columns.set(event.data.slot, takes);
  }
  return orderSlots([...columns].map(([slot, takes]) => ({ slot, takes })));
}

/**
 * The take on stage: the selected one when it is on the board, else the first picked, else the
 * first that is not rejected, else the first; with its slot and its number in the slot. Null for
 * an empty board. The next and previous take commands step from it.
 */
export function stagedTake(
  columns: readonly Column[],
  selected: string | null,
): { take: Take; slot: string; n: number } | null {
  const all = columns.flatMap((column) =>
    column.takes.map((take, index) => ({ take, slot: column.slot, n: index + 1 })),
  );
  return (
    all.find((entry) => entry.take.id === selected) ??
    all.find((entry) => entry.take.status === 'picked') ??
    all.find((entry) => entry.take.status !== 'rejected') ??
    all[0] ??
    null
  );
}

/**
 * Orders board columns: in the order their first take came, except that numbered slots of one
 * series (`slide-1`, `slide-2`, … `slide-10`) stand in number order where the series first shows,
 * so a carousel reads in slide order even when a slide was made again later.
 */
export function orderSlots<T extends { slot: string }>(columns: readonly T[]): T[] {
  const series = (slot: string) => /^(.*?)(\d+)$/.exec(slot);
  const firstOf = new Map<string, number>();
  columns.forEach((column, index) => {
    const prefix = series(column.slot)?.[1] ?? `\u0000${column.slot}`;
    if (!firstOf.has(prefix)) firstOf.set(prefix, index);
  });
  return columns
    .map((column, index) => {
      const match = series(column.slot);
      const prefix = match?.[1] ?? `\u0000${column.slot}`;
      return { column, rank: firstOf.get(prefix) ?? index, number: Number(match?.[2] ?? 0) };
    })
    .sort((a, b) => a.rank - b.rank || a.number - b.number)
    .map((entry) => entry.column);
}

/**
 * One tile of a slot column: a take, or the stems of one source (`audio.separate` takes with the
 * same parent) grouped into one tile. `n` is the take number in the column.
 */
export type BoardItem =
  | { kind: 'take'; take: Take; n: number }
  | { kind: 'stems'; source: string; stems: { take: Take; n: number; stem: string }[] };

/**
 * Groups the stems of one source in a column into one item, at the place of its first stem; every
 * other take stays an item of its own, in order.
 */
export function boardItems(takes: readonly Take[]): BoardItem[] {
  const items: BoardItem[] = [];
  const groups = new Map<string, Extract<BoardItem, { kind: 'stems' }>>();
  takes.forEach((take, index) => {
    const record = take.record;
    const stem = record?.made.settings?.['stem'];
    const source = record?.parents[0];
    if (
      record?.made.tool !== 'audio.separate' ||
      typeof stem !== 'string' ||
      source === undefined
    ) {
      items.push({ kind: 'take', take, n: index + 1 });
      return;
    }
    const group = groups.get(source);
    if (group !== undefined) {
      group.stems.push({ take, n: index + 1, stem });
      return;
    }
    const made: Extract<BoardItem, { kind: 'stems' }> = {
      kind: 'stems',
      source,
      stems: [{ take, n: index + 1, stem }],
    };
    groups.set(source, made);
    items.push(made);
  });
  return items;
}

/**
 * The newest beats asset (`audio.beats`) made from an audio asset, so its waveform can show the
 * beats; undefined when there is none.
 */
export function beatsOf(id: string, assets: readonly AssetRecord[]): AssetRecord | undefined {
  return assets.findLast(
    (asset) => asset.made.tool === 'audio.beats' && asset.parents.includes(id),
  );
}

/**
 * What an asset was made from: its ancestors through `parents`, oldest first, then the asset.
 * `byId` holds the records by asset id.
 */
export function madeFrom(id: string, byId: ReadonlyMap<string, AssetRecord>): AssetRecord[] {
  const chain: AssetRecord[] = [];
  const seen = new Set<string>();
  const visit = (next: string) => {
    if (seen.has(next)) return;
    seen.add(next);
    const record = byId.get(next);
    if (record === undefined) return;
    record.parents.forEach(visit);
    chain.push(record);
  };
  visit(id);
  return chain;
}

/**
 * The versions of one block (its `doc.put` events), oldest first.
 */
export function blockHistory(events: readonly StudioEvent[], block: string) {
  return events.flatMap((event) =>
    isKnownEvent(event) && event.type === 'doc.put' && event.data.id === block
      ? [{ id: event.id, at: event.at, by: event.by, title: event.data.title }]
      : [],
  );
}

/**
 * One row of the delivery table: a deliverable, its latest version, the checks on that version
 * and the ones among them that block delivery.
 */
export interface DeliveryRow {
  /**
   * The deliverable, for example a platform file.
   */
  deliverable: string;
  /**
   * The latest version number.
   */
  version: number;
  /**
   * The asset of that version.
   */
  asset: string;
  /**
   * The checks on the asset of that version.
   */
  checks: CheckResult[];
  /**
   * The checks that block delivery (`deliveryBlockers`).
   */
  blockers: CheckResult[];
}

/**
 * The delivery table of a run: one row per deliverable, in plan order.
 */
export function deliveryRows(state: RunState): DeliveryRow[] {
  const blockers = deliveryBlockers(state);
  const checks = Object.values(state.checks);
  return deliverablesInPlanOrder(state).flatMap(([deliverable, versions]) => {
    const latest = versions.at(-1);
    if (latest === undefined) return [];
    return [
      {
        deliverable,
        version: latest.version,
        asset: latest.asset,
        checks: checks.filter((check) => check.asset === latest.asset),
        blockers: blockers.filter((check) => check.asset === latest.asset),
      },
    ];
  });
}

/**
 * One delivered file: the final file of a deliverable for a platform, with its spec checks.
 */
export interface DeliveredRow {
  /**
   * The deliverable it is the final file of.
   */
  deliverable: string;
  /**
   * The platform presets it serves, such as `reels`, or `tiktok, reels, shorts` for one file
   * that serves three.
   */
  platform: string;
  /**
   * Its path in the project, `deliver/<platform>/<deliverable>.<ext>`, or its path under
   * `deliver/superseded/` when a later delivery replaced it.
   */
  path: string;
  /**
   * True when a later version of the deliverable replaced it: it is no longer delivered.
   */
  superseded: boolean;
  /**
   * The checks on the file.
   */
  checks: CheckResult[];
  /**
   * The checks that block delivery (`deliveryBlockers`).
   */
  blockers: CheckResult[];
}

/**
 * The files of a run delivered to a platform (`deliver.platform`), in the order they were made.
 */
export function deliveredRows(state: RunState, assets: readonly AssetRecord[]): DeliveredRow[] {
  const blockers = deliveryBlockers(state);
  const checks = Object.values(state.checks);
  return state.deliveries.map((entry) => {
    const record = assets.find((asset) => asset.id === entry.asset);
    const ext = /\.[^./]+$/.exec(record?.path ?? '')?.[0] ?? '';
    return {
      deliverable: entry.deliverable,
      platform: servedPlatforms(entry).join(', '),
      path: deliveryFilePath(entry, ext),
      superseded: entry.superseded !== undefined,
      checks: checks.filter((check) => check.asset === entry.asset),
      blockers: blockers.filter((check) => check.asset === entry.asset),
    };
  });
}

/**
 * What a check is on, in the words of the delivery table: the run, a delivered file
 * (`clip-1 for reels`), a version (`clip-2 v1`), a take of a slot, or the asset id.
 */
export function checkSubject(state: RunState, check: CheckResult): string {
  const asset = check.asset;
  if (asset === undefined) return 'the run';
  const delivered = state.deliveries.find((entry) => entry.asset === asset);
  if (delivered !== undefined) {
    return `${delivered.deliverable} for ${servedPlatforms(delivered).join(', ')}`;
  }
  for (const [deliverable, versions] of Object.entries(state.versions)) {
    const version = versions.findLast((entry) => entry.asset === asset);
    if (version !== undefined) return `${deliverable} v${version.version}`;
  }
  const slot = Object.entries(state.slots).find(([, takes]) => takes.includes(asset))?.[0];
  return slot === undefined ? asset : `a take of ${slot}`;
}

/**
 * The concept the user picked: the latest gate answer that names one of the concept ids.
 */
export function pickedConcept(state: RunState, ids: readonly string[]): string | null {
  return state.resolvedGates.findLast((gate) => ids.includes(gate.answer))?.answer ?? null;
}

/**
 * The page URL of an asset file: from the studio server, or the snapshot's own copy.
 */
export function mediaUrl(record: AssetRecord): string {
  return `${mediaPrefix()}${record.path.split('/').map(encodeURIComponent).join('/')}`;
}

/**
 * A time in seconds as m:ss.s, for example 1:02.5.
 */
export function timeText(seconds: number): string {
  const whole = Math.floor(seconds / 60);
  return `${whole}:${(seconds - whole * 60).toFixed(1).padStart(4, '0')}`;
}
