import {
  type CheckChange,
  type NoteState,
  type PromiseState,
  type RunState,
  type VersionEntry,
  deliverablesInPlanOrder,
  isNoteOpen,
  sortedNotes,
  versionOf,
} from '../../../src/core/pure.js';

/**
 * One deliverable in the review room: its versions, oldest first.
 */
export interface ReviewDeliverable {
  /**
   * The deliverable name.
   */
  name: string;
  /**
   * Its versions in the order they were added.
   */
  versions: VersionEntry[];
}

/**
 * The deliverables that have a version, in plan order (`deliverablesInPlanOrder`).
 */
export function reviewDeliverables(state: RunState): ReviewDeliverable[] {
  return deliverablesInPlanOrder(state).map(([name, versions]) => ({ name, versions }));
}

/**
 * Where the review room stands: the deliverable and version shown. A pick that no longer exists
 * (a replay before it, a new run) falls back to the deliverable with the newest version and its
 * latest version.
 */
export function reviewFocus(
  deliverables: readonly ReviewDeliverable[],
  pick: { deliverable: string | null; version: number | null },
): { deliverable: ReviewDeliverable; version: VersionEntry; before: VersionEntry | null } | null {
  const newest = [...deliverables].sort((a, b) =>
    (b.versions.at(-1)?.at ?? '').localeCompare(a.versions.at(-1)?.at ?? ''),
  )[0];
  const deliverable = deliverables.find((entry) => entry.name === pick.deliverable) ?? newest;
  if (deliverable === undefined) return null;
  const index = deliverable.versions.findIndex((entry) => entry.version === pick.version);
  const at = index === -1 ? deliverable.versions.length - 1 : index;
  const version = deliverable.versions[at]!;
  return { deliverable, version, before: deliverable.versions[at - 1] ?? null };
}

/**
 * A note as the review room lists it: the note, the version it is pinned to and its number among
 * the notes of that version (1, 2, … in time order).
 */
export interface ReviewNote {
  /**
   * The note.
   */
  note: NoteState;
  /**
   * The version the note is pinned to.
   */
  version: number;
  /**
   * The version in words: `v2`, or `take 2` for a file with no versions.
   */
  label: string;
  /**
   * The number of the note on its version, shown on its pin.
   */
  n: number;
  /**
   * Where the note stands: waits for an answer, answered, or addressed in a later version.
   */
  status: 'open' | 'answered' | 'addressed';
}

/**
 * The notes on the versions of one deliverable: newest version first, then by round and time.
 */
export function deliverableNotes(state: RunState, deliverable: string): ReviewNote[] {
  return notesOn(state, (asset) => {
    const pinned = versionOf(state, asset);
    if (pinned?.deliverable !== deliverable) return null;
    return { version: pinned.version, label: `v${pinned.version}` };
  });
}

/**
 * The notes on the assets that `versionAt` knows as versions of one file: newest version first,
 * then by round and time.
 */
export function notesOn(
  state: RunState,
  versionAt: (asset: string) => { version: number; label: string } | null,
): ReviewNote[] {
  const counts = new Map<number, number>();
  const notes = sortedNotes(state).flatMap((note) => {
    const pinned = note.asset === undefined ? null : versionAt(note.asset);
    if (pinned === null) return [];
    const n = (counts.get(pinned.version) ?? 0) + 1;
    counts.set(pinned.version, n);
    const status: ReviewNote['status'] = isNoteOpen(note)
      ? 'open'
      : note.addressedIn === undefined
        ? 'answered'
        : 'addressed';
    return [{ note, version: pinned.version, label: pinned.label, n, status }];
  });
  return notes.sort((a, b) => b.version - a.version);
}

/**
 * The number of notes pinned in the current round, which a `notes` answer at the final gate
 * sends to the agent.
 */
export function roundNoteCount(state: RunState): number {
  return Object.values(state.notes).filter((note) => note.round === state.reviewRound).length;
}

/**
 * A count of pinned notes in words, as the Send buttons, the palette and the gate answer write
 * it: `1 pinned note`, `3 pinned notes`.
 */
export function pinnedNotesText(count: number): string {
  return `${count} pinned ${count === 1 ? 'note' : 'notes'}`;
}

/**
 * A time in seconds as m:ss.s, for example 0:02.5.
 */
export function pinTime(seconds: number): string {
  const whole = Math.floor(seconds / 60);
  return `${whole}:${(seconds - whole * 60).toFixed(1).padStart(4, '0')}`;
}

/**
 * The time a note is pinned to, as the review room shows it: `0:02.5`, a range `0:00.0–0:00.6`,
 * or `no time`.
 */
export function noteTime(note: NoteState): string {
  if (note.atS === undefined) return 'no time';
  return note.endS === undefined ? pinTime(note.atS) : `${pinTime(note.atS)}–${pinTime(note.endS)}`;
}

/**
 * Where a time sits on a timeline of the given length, as a percentage from 0 to 100.
 */
export function timelinePercent(seconds: number, durationS: number): number {
  if (!(durationS > 0)) return 0;
  return Math.min(100, Math.max(0, (seconds / durationS) * 100));
}

/**
 * The words of a check change in the check diff, with the tone of its chip.
 */
export const CHANGE_TEXT: Record<CheckChange, { text: string; tone: string }> = {
  fixed: { text: 'fixed', tone: 'ok' },
  broke: { text: 'broke', tone: 'risk' },
  still_failing: { text: 'still failing', tone: 'risk' },
  still_not_run: { text: 'still not run', tone: 'warn' },
  still_passing: { text: 'still passing', tone: 'neutral' },
  new: { text: 'new', tone: 'info' },
  not_rechecked: { text: 'not rechecked', tone: 'warn' },
};

/**
 * The line for a version with no version before it in this run. Version numbers count across the
 * project, so v2 can be the first version of a run when v1 belongs to an earlier run.
 */
export function firstVersionText(deliverable: string, version: number): string {
  return version === 1
    ? `v1 is the first version of ${deliverable}: nothing to compare yet.`
    : `v${version} is the first version of ${deliverable} in this run (earlier versions are in other runs): nothing to compare yet.`;
}

/**
 * The chip of a promised item: `delivered` with a file for its platform, `finished` with a version
 * and no such file. An item with no version is `missing` when the run is past delivery (at wrap or
 * ended), else `pending`, since its version can still come.
 */
export function promiseChip(
  state: Pick<RunState, 'ended' | 'stage'>,
  item: PromiseState,
): { text: string; tone: string } {
  if (item !== 'missing') return { text: item, tone: 'ok' };
  if (state.ended || state.stage === 'W7') return { text: 'missing', tone: 'risk' };
  return { text: 'pending', tone: 'neutral' };
}

/**
 * A region drawn by a drag, in fractions of the frame: the rectangle between two points, kept
 * inside the frame. Null when the drag is too small to be a region (under 3% in both
 * directions), so a tap pins a time only.
 */
export function dragRegion(
  from: { x: number; y: number },
  to: { x: number; y: number },
): { x: number; y: number; w: number; h: number } | null {
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  const x1 = clamp(Math.min(from.x, to.x));
  const y1 = clamp(Math.min(from.y, to.y));
  const x2 = clamp(Math.max(from.x, to.x));
  const y2 = clamp(Math.max(from.y, to.y));
  if (x2 - x1 < 0.03 && y2 - y1 < 0.03) return null;
  // Round the corners, then take the size from them, so x + w never passes 1 by rounding.
  const round = (value: number) => Number(value.toFixed(3));
  const [x, y] = [round(x1), round(y1)];
  return { x, y, w: Number((round(x2) - x).toFixed(3)), h: Number((round(y2) - y).toFixed(3)) };
}

/**
 * An area of the frame, in fractions of its size.
 */
export type Region = { x: number; y: number; w: number; h: number };

/**
 * A note being written: where it is pinned.
 */
export interface Draft {
  /**
   * The time in seconds, or undefined for a note on the whole file.
   */
  atS: number | undefined;
  /**
   * The end of a time range in seconds.
   */
  endS?: number;
  /**
   * The area of the frame, in fractions of its size.
   */
  region?: Region;
}

/**
 * A time as a note keeps it: seconds with two decimals.
 */
export const round2 = (value: number) => Number(value.toFixed(2));
