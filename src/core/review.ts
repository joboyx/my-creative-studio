import {
  type CheckResult,
  type DeliveryEntry,
  type LockedPlan,
  type NoteState,
  RIGHTS_LOG_PLATFORM,
  type RunState,
  type VersionEntry,
  currentDeliveries,
  servedPlatforms,
} from './run-state.js';
import type { CheckKind } from './schema/event.js';

/**
 * The review room (W5): notes pinned to versions, the check diff between versions, and the
 * promise held against what was finished and delivered. Every function here reads the run state only, so the
 * CLI and the studio page compute the same answers. Browser-safe: `pure.ts` exports it.
 *
 * @module
 */

/**
 * A version of a deliverable: its name and number.
 */
export interface VersionRef {
  /**
   * The deliverable name.
   */
  deliverable: string;
  /**
   * The version number.
   */
  version: number;
}

/**
 * Returns the deliverable and version an asset is, or null when it is no version (a take, a
 * source). An asset recorded as two versions is the later one.
 */
export function versionOf(state: RunState, asset: string): VersionRef | null {
  let found: VersionRef | null = null;
  for (const [deliverable, versions] of Object.entries(state.versions)) {
    for (const entry of versions) {
      if (entry.asset === asset) found = { deliverable, version: entry.version };
    }
  }
  return found;
}

/**
 * The version a file stands for: the file itself when it is a version, else the nearest version on
 * the lines of its parents, through the takes between them (a crop, then a JPEG). Null for a file
 * made from no version, or from versions of several works (a mix), which is a work of its own.
 */
export function versionBehind(
  state: RunState,
  asset: string,
  parentsOf: (asset: string) => readonly string[],
): (VersionRef & { asset: string }) | null {
  const found: (VersionRef & { asset: string })[] = [];
  const seen = new Set<string>();
  const visit = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    const version = versionOf(state, id);
    if (version === null) parentsOf(id).forEach(visit);
    else found.push({ ...version, asset: id });
  };
  visit(asset);
  if (new Set(found.map(({ deliverable }) => deliverable)).size !== 1) return null;
  return found.reduce((newest, ref) => (ref.version > newest.version ? ref : newest));
}

/**
 * A delivered file that holds an older version than the newest one that is not rejected.
 */
export interface OutdatedDelivery {
  /**
   * The asset of the delivered file.
   */
  asset: string;
  /**
   * The name it was delivered under.
   */
  delivered_as: string;
  /**
   * The deliverable whose version it holds.
   */
  deliverable: string;
  /**
   * The version it holds.
   */
  version: number;
  /**
   * The newest version of that deliverable.
   */
  newest: number;
}

/**
 * The current deliveries that a later version left behind: the user's note was answered with a
 * new version, and the file in `deliver/` is still the earlier one.
 */
export function outdatedDeliveries(
  state: RunState,
  parentsOf: (asset: string) => readonly string[],
): OutdatedDelivery[] {
  return currentDeliveries(state).flatMap((entry) => {
    // Subtitles also have the video they go with as a parent, so they name two works.
    const [behind, ...others] = parentsOf(entry.asset).flatMap(
      (parent) => versionBehind(state, parent, parentsOf) ?? [],
    );
    if (behind === undefined || others.length > 0) return [];
    const { deliverable, version } = behind;
    const newest = state.versions[deliverable]?.findLast(
      (made) => state.assets[made.asset] !== 'rejected',
    )?.version;
    return newest === undefined || newest <= version
      ? []
      : [{ asset: entry.asset, delivered_as: entry.deliverable, deliverable, version, newest }];
  });
}

/**
 * Returns the deliverables that have a version, with their versions, in the order of the plan the
 * user approved (its row ids are the deliverable names), so the page lists clip-1, clip-2, clip-3
 * also when the agent made clip-3 first. A deliverable that is no row of the plan, or any
 * deliverable before a plan is approved, comes after them in the order its first version was
 * added.
 */
export function deliverablesInPlanOrder(state: RunState): [string, VersionEntry[]][] {
  const rows = state.plan?.rows.map((row) => row.id) ?? [];
  const rank = (name: string) => {
    const index = rows.indexOf(name);
    return index === -1 ? rows.length : index;
  };
  // Array.prototype.sort is stable, so names off the plan keep the order they were added in.
  return Object.entries(state.versions)
    .filter(([, versions]) => versions.length > 0)
    .sort(([a], [b]) => rank(a) - rank(b));
}

/**
 * Where a note is pinned in its asset: a time, a time range and a region, as the run format
 * writes them.
 */
export interface NotePin {
  /**
   * The time in seconds.
   */
  at_s?: number;
  /**
   * The end of a time range in seconds.
   */
  end_s?: number;
  /**
   * The region in fractions of the frame or image size.
   */
  region?: { x: number; y: number; w: number; h: number };
}

/**
 * Returns what is wrong with a note's pin, as one sentence, or null when it is valid: a range end
 * needs a start after which it comes, and a region must lie inside the frame.
 */
export function notePinProblem(pin: NotePin): string | null {
  const { at_s, end_s, region } = pin;
  if (end_s !== undefined && at_s === undefined) return 'a time range needs a start time too';
  if (end_s !== undefined && at_s !== undefined && end_s <= at_s) {
    return 'the end of a time range must come after its start';
  }
  if (region !== undefined) {
    if (region.w <= 0 || region.h <= 0) return 'a region needs a width and a height above 0';
    // A small tolerance: fractions from a browser drag can add up to 1.0000000001.
    if (region.x + region.w > 1.000001 || region.y + region.h > 1.000001) {
      return 'a region must lie inside the frame (x + w and y + h at most 1)';
    }
  }
  return null;
}

/**
 * Tells whether a note waits for an answer: nobody has answered it yet.
 */
export function isNoteOpen(note: NoteState): boolean {
  return note.answers.length === 0;
}

/**
 * The notes of the user that wait for an answer, oldest first.
 */
export function openUserNotes(state: RunState): NoteState[] {
  return Object.values(state.notes)
    .filter((note) => note.by === 'user' && isNoteOpen(note))
    .sort((a, b) => a.at.localeCompare(b.at));
}

/**
 * The notes of a run in the order a reviewer reads them: by round, then by the time in the asset
 * (a note with no time first), then by when they were added.
 */
export function sortedNotes(state: RunState): NoteState[] {
  return Object.values(state.notes).sort(
    (a, b) => a.round - b.round || (a.atS ?? -1) - (b.atS ?? -1) || a.at.localeCompare(b.at),
  );
}

/**
 * How one check changed from a version to the next. A `not_run` verdict counts as not passing,
 * the same as for delivery.
 *
 * - `fixed`: not passing before, passing now;
 * - `broke`: passing before, not passing now;
 * - `still_failing`: not passing in both, and the new version's check ran and failed;
 * - `still_not_run`: not passing in both, and the new version's check did not run;
 * - `still_passing`: passing in both;
 * - `new`: recorded on the new version only;
 * - `not_rechecked`: recorded on the version before only.
 */
export type CheckChange =
  'fixed' | 'broke' | 'still_failing' | 'still_not_run' | 'still_passing' | 'new' | 'not_rechecked';

/**
 * One check of the check diff: its result on the version before and on the new version.
 */
export interface CheckDiffRow {
  /**
   * The check name.
   */
  name: string;
  /**
   * The check kind.
   */
  kind: CheckKind;
  /**
   * The result on the version before, or null when it had none.
   */
  before: CheckResult | null;
  /**
   * The result on the new version, or null when it has none.
   */
  after: CheckResult | null;
  /**
   * How it changed.
   */
  change: CheckChange;
}

/**
 * The checks of one version of a deliverable against the version before it.
 */
export interface CheckDiff {
  /**
   * The deliverable name.
   */
  deliverable: string;
  /**
   * The version before.
   */
  from: VersionEntry;
  /**
   * The new version.
   */
  to: VersionEntry;
  /**
   * One row per check name and kind, what needs a look first: broke, still failing, still not
   * run, fixed, new, not rechecked, still passing; then by name.
   */
  rows: CheckDiffRow[];
}

const CHANGE_ORDER: readonly CheckChange[] = [
  'broke',
  'still_failing',
  'still_not_run',
  'fixed',
  'new',
  'not_rechecked',
  'still_passing',
];

function changeOf(before: CheckResult | null, after: CheckResult | null): CheckChange {
  if (before === null) return 'new';
  if (after === null) return 'not_rechecked';
  const was = before.verdict === 'pass';
  const is = after.verdict === 'pass';
  if (was) return is ? 'still_passing' : 'broke';
  if (is) return 'fixed';
  return after.verdict === 'not_run' ? 'still_not_run' : 'still_failing';
}

/**
 * The check diff of one version of a deliverable (the latest when `version` is left out) against
 * the version before it in the run, matched by check kind and name. Null when the deliverable
 * has no such version or no version before it.
 */
export function checkDiff(
  state: RunState,
  deliverable: string,
  version?: number,
): CheckDiff | null {
  const versions = state.versions[deliverable] ?? [];
  const at =
    version === undefined
      ? versions.length - 1
      : versions.findLastIndex((entry) => entry.version === version);
  const to = versions[at];
  const from = at > 0 ? versions[at - 1] : undefined;
  if (to === undefined || from === undefined) return null;
  const checks = Object.values(state.checks);
  const keyed = (asset: string) =>
    new Map(
      checks
        .filter((check) => check.asset === asset)
        .map((check) => [`${check.kind}\u0000${check.name}`, check] as const),
    );
  const before = keyed(from.asset);
  const after = keyed(to.asset);
  const keys = [...new Set([...before.keys(), ...after.keys()])];
  const rows = keys.map((key): CheckDiffRow => {
    const b = before.get(key) ?? null;
    const a = after.get(key) ?? null;
    const sample = (a ?? b)!;
    return { name: sample.name, kind: sample.kind, before: b, after: a, change: changeOf(b, a) };
  });
  rows.sort(
    (x, y) =>
      CHANGE_ORDER.indexOf(x.change) - CHANGE_ORDER.indexOf(y.change) ||
      x.name.localeCompare(y.name),
  );
  return { deliverable, from, to, rows };
}

/**
 * The length of an asset in seconds from its latest `duration` check, or null when none was
 * measured.
 */
export function measuredLength(state: RunState, asset: string): number | null {
  const value = Object.values(state.checks).findLast(
    (check) => check.asset === asset && check.name === 'duration',
  )?.value;
  return typeof value === 'number' ? value : null;
}

/**
 * The finished file of a deliverable: its newest version that is not rejected, or null when it has
 * none.
 */
export function finishedVersion(state: RunState, deliverable: string): VersionEntry | null {
  return (
    state.versions[deliverable]?.findLast((entry) => state.assets[entry.asset] !== 'rejected') ??
    null
  );
}

/**
 * How far a promised file came: `delivered` when a platform copy of it exists, `finished` when it
 * has a finished version (`finishedVersion`) and no platform copy, `missing` when it has neither.
 */
export type PromiseState = 'delivered' | 'finished' | 'missing';

/**
 * One promised item against what was made: a deliverable of the plan for one platform (or for any
 * platform, when the brief names none), its finished version and its delivered file.
 */
export interface PromiseItem {
  /**
   * The deliverable: its id in the plan.
   */
  deliverable: string;
  /**
   * Its title in the plan, or the deliverable id when the plan does not name it.
   */
  title: string;
  /**
   * The platform preset, or null when the brief names no platforms.
   */
  platform: string | null;
  /**
   * Whether the plan names the deliverable (see `promiseItems` for one it does not).
   */
  planned: boolean;
  /**
   * The planned length in seconds, or null when the plan gives none (a picture) or does not name
   * the deliverable.
   */
  promisedS: number | null;
  /**
   * The latest version number of the deliverable, or null when it has none.
   */
  version: number | null;
  /**
   * How far the item came.
   */
  state: PromiseState;
  /**
   * The finished version of the deliverable, or null when it has none.
   */
  finished: VersionEntry | null;
  /**
   * The measured length of the finished version, or null when there is none or it was not measured.
   */
  finishedS: number | null;
  /**
   * The latest delivered file of the deliverable for the platform, or null when it has none.
   */
  delivery: DeliveryEntry | null;
  /**
   * The measured length of the delivered file, or null when there is none or it was not measured.
   */
  deliveredS: number | null;
}

/*
 * The part of a promise item that says how far it came.
 */
function progressOf(
  state: RunState,
  deliverable: string,
  delivery: DeliveryEntry | null,
): Pick<PromiseItem, 'state' | 'finished' | 'finishedS' | 'delivery' | 'deliveredS' | 'version'> {
  const finished = finishedVersion(state, deliverable);
  return {
    state: delivery !== null ? 'delivered' : finished !== null ? 'finished' : 'missing',
    version: state.versions[deliverable]?.at(-1)?.version ?? null,
    finished,
    finishedS: finished === null ? null : measuredLength(state, finished.asset),
    delivery,
    deliveredS: delivery === null ? null : measuredLength(state, delivery.asset),
  };
}

/**
 * The promise against what was made: one item per deliverable of the plan the user approved
 * at the storyboard gate and per platform of the brief, held against the current delivered files
 * (a superseded delivery is not one of them). Null before the plan is approved.
 *
 * Legacy only: a plan locked before storyboards named their `deliverables` took every row as a
 * deliverable, also when the rows were the shots of one film. When such a plan has no named
 * deliverable, no current delivery is one of its rows, and the run delivered work under other
 * names, its rows were shots: the items are then the delivered works (not the rights log), each
 * with no promised length, since the plan never named them. A run that delivered nothing is read
 * the same way from the names of its versions.
 */
export function promiseItems(state: RunState): PromiseItem[] | null {
  const plan = state.plan;
  if (plan === null) return null;
  const current = currentDeliveries(state);
  const works = current.filter((entry) => entry.platform !== RIGHTS_LOG_PLATFORM);
  const delivered = works.map((entry) => entry.deliverable);
  if (namesOtherWork(plan, delivered)) {
    return works.map((delivery) => ({
      deliverable: delivery.deliverable,
      title: delivery.deliverable,
      platform: delivery.platform,
      planned: false,
      promisedS: null,
      ...progressOf(state, delivery.deliverable, delivery),
    }));
  }
  const made = Object.keys(state.versions);
  if (works.length === 0 && namesOtherWork(plan, made)) {
    return made.map((deliverable) => ({
      deliverable,
      title: deliverable,
      platform: null,
      planned: false,
      promisedS: null,
      ...progressOf(state, deliverable, null),
    }));
  }
  const platforms: (string | null)[] = plan.platforms.length === 0 ? [null] : plan.platforms;
  return plan.rows.flatMap((row) =>
    platforms.map((platform): PromiseItem => {
      const delivery =
        current.findLast(
          (entry) =>
            entry.deliverable === row.id &&
            (platform === null || servedPlatforms(entry).includes(platform)),
        ) ?? null;
      return {
        deliverable: row.id,
        title: row.title,
        platform,
        planned: true,
        promisedS: row.lengthS,
        ...progressOf(state, row.id, delivery),
      };
    }),
  );
}

/*
 * Legacy only (see `promiseItems`): whether the rows of a plan were shots, because the run made
 * work and none of it has the name of a row.
 */
function namesOtherWork(plan: LockedPlan, made: readonly string[]): boolean {
  const rows = new Set(plan.rows.map((row) => row.id));
  return (
    plan.rows.every((row) => row.named !== true) &&
    made.length > 0 &&
    made.every((deliverable) => !rows.has(deliverable))
  );
}
