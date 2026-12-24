import type {
  AnswerChannel,
  AssetStatus,
  Author,
  CheckVerdict,
  EventDataOf,
  GateMode,
  GatePreset,
  KnownEvent,
  PartName,
  Size,
  Stage,
} from './schema/event.js';

/**
 * A gate that waits for an answer: the `gate.open` data (gate, title, detail, asset, options),
 * when it opened and in which stage.
 */
export type OpenGate = EventDataOf<'gate.open'> & {
  /**
   * When the gate opened.
   */
  at: string;
  /**
   * The stage the run was in when the gate opened, or null before the first `stage.enter`.
   */
  stage: Stage | null;
};

/**
 * A gate the user or an auto mode answered.
 */
export interface ResolvedGate {
  /**
   * The gate name.
   */
  gate: string;
  /**
   * The question of the open gate, or null when no open gate matched.
   */
  title: string | null;
  /**
   * The answer.
   */
  answer: string;
  /**
   * A note that came with the answer.
   */
  note?: string;
  /**
   * Who answered.
   */
  by: Author;
  /**
   * Where the answer was given (the page or the CLI); absent on older answers and auto passes.
   */
  via?: AnswerChannel;
  /**
   * Set on an automatic pass that stopped counting at an `ask` gate, because the user gave the
   * free run a budget after it (see `expireFreePasses` in `rules/gates.ts`).
   */
  expired?: true;
  /**
   * When the gate was answered.
   */
  at: string;
  /**
   * The 0-based index of the answer event in the run, to order it against other events.
   */
  index: number;
  /**
   * The stage the gate was asked in: the stage at its `gate.open`, or at the answer when no
   * open gate matched (an auto gate passes with no `gate.open`). Null before the first
   * `stage.enter`.
   */
  stage: Stage | null;
  /**
   * What the run held when the user passed the final gate with this answer; set on every passing
   * `final` answer (see `finalBinding` in `rules/delivery.ts`).
   */
  binding?: FinalBinding;
}

/**
 * What the user saw when they passed the final gate: the assets, takes, versions, picks and check
 * verdicts of the run at that answer. A later change to any of them makes the pass stale (see `finalPassChanges`
 * in `rules/delivery.ts`).
 */
export interface FinalBinding {
  /**
   * Every asset of the run at the answer.
   */
  assets: string[];
  /**
   * The asset of every version of every deliverable.
   */
  versions: string[];
  /**
   * The asset of every take of every slot.
   */
  takes: string[];
  /**
   * The picked assets.
   */
  picked: string[];
  /**
   * The verdict of each check that counted at the answer, by check id; the checks of delivered
   * files are left out.
   */
  checks: Record<string, CheckVerdict>;
  /**
   * The file hash of each asset at the answer whose `asset.add` carried one (see `assetHashes`).
   */
  hashes: Record<string, string>;
}

/**
 * The promise fixed at W1: what the run will make and with which provider and model.
 * Hand-written: it renames `length_s` to `lengthS`.
 */
export interface PromiseLock {
  /**
   * The provider.
   */
  provider: string;
  /**
   * The model.
   */
  model: string;
  /**
   * The length in seconds.
   */
  lengthS: number;
  /**
   * The format, for example `9:16`.
   */
  format: string;
  /**
   * The motion, for example `live action`.
   */
  motion: string;
  /**
   * When the promise was locked.
   */
  at: string;
  /**
   * The 0-based index of the lock event in the run.
   */
  index: number;
}

/**
 * One paid call: its reservation, and its settlement or release.
 */
export interface SpendCall {
  /**
   * The provider, or null when the call was settled without a reservation.
   */
  provider: string | null;
  /**
   * The model, when the reservation named one.
   */
  model?: string;
  /**
   * The reserved amount in US dollars.
   */
  reservedUsd: number;
  /**
   * The settled amount in US dollars, or null before settlement.
   */
  settledUsd: number | null;
  /**
   * Where the call is: reserved, settled, or released without a charge.
   */
  state: 'reserved' | 'settled' | 'released';
  /**
   * Where the settled amount comes from, when the settlement said it: the provider's reported
   * cost, the cost model applied to the output, or the reserved worst case (outcome unknown).
   */
  basis?: 'provider' | 'cost_model' | 'reserved';
  /**
   * The process of the paid tool that made the reservation (its pid and a hash of its machine
   * name); a reservation made by hand has none.
   */
  owner?: { pid: number; host: string };
}

/**
 * The latest result of one check: the `check` event data (id, asset, kind, name, metric, value,
 * threshold, verdict, evidence), when it was recorded, and its place in the run.
 */
export type CheckResult = EventDataOf<'check'> & {
  /**
   * When the result was recorded.
   */
  at: string;
  /**
   * The 0-based index of the check event in the run, to order it against other events.
   */
  index: number;
};

/**
 * One answer to a review note.
 */
export interface NoteAnswer {
  /**
   * The answer text.
   */
  text: string;
  /**
   * Who answered.
   */
  by: Author;
  /**
   * When it was answered.
   */
  at: string;
  /**
   * The version of the note's deliverable that resolves the note, when the answer names one.
   */
  addressedIn?: number;
}

/**
 * A review note with the answers to it. Hand-written: it renames `at_s` to `atS` and `end_s` to
 * `endS`.
 */
export interface NoteState {
  /**
   * The note id.
   */
  note: string;
  /**
   * The asset the note is pinned to.
   */
  asset?: string;
  /**
   * The time in the asset, in seconds.
   */
  atS?: number;
  /**
   * The end of a time range in the asset, in seconds.
   */
  endS?: number;
  /**
   * The region of the frame or image, in fractions of its size.
   */
  region?: { x: number; y: number; w: number; h: number };
  /**
   * The note text.
   */
  text: string;
  /**
   * Who wrote the note.
   */
  by: Author;
  /**
   * When the note was added.
   */
  at: string;
  /**
   * The review round the note belongs to (see `RunState.reviewRound`).
   */
  round: number;
  /**
   * The answers, oldest first.
   */
  answers: NoteAnswer[];
  /**
   * The version that resolves the note: from the latest answer that names one.
   */
  addressedIn?: number;
}

/**
 * One deliverable of the plan the user approved at the storyboard gate, with its length.
 */
export interface PlanRow {
  /**
   * The deliverable name: an entry of the storyboard's `deliverables`, or the row id (also the
   * slot) of a storyboard with none.
   */
  id: string;
  /**
   * The title of the deliverable or row.
   */
  title: string;
  /**
   * The planned length in seconds: the deliverable's `length_s`, or the row's `out_s - in_s`; null
   * for a row with no times, such as a picture.
   */
  lengthS: number | null;
  /**
   * True when the storyboard named it in its `deliverables`; false for a row of a storyboard
   * with no such list, which counts as a deliverable of its own.
   */
  named: boolean;
}

/**
 * The plan as it was when the storyboard gate passed: what the run promised to deliver. Its
 * deliverables come from the `storyboard` blocks and its platforms from the `platforms` list of
 * the brief.
 */
export interface LockedPlan {
  /**
   * The deliverables of every storyboard block, in block order: the `deliverables` of a block
   * that names them, else its rows in row order.
   */
  rows: PlanRow[];
  /**
   * The platform presets of the brief; empty when the brief names none.
   */
  platforms: string[];
  /**
   * When the gate passed.
   */
  at: string;
  /**
   * The 0-based index of the passing answer in the run.
   */
  index: number;
}

/**
 * The latest version of one composed block: the `doc.put` data (block, id, title, body), who
 * wrote it and when.
 */
export type DocState = EventDataOf<'doc.put'> & {
  /**
   * Who wrote it.
   */
  by: Author;
  /**
   * When it was written.
   */
  at: string;
};

/**
 * One line of the run feed.
 */
export interface FeedItem {
  /**
   * When it happened.
   */
  at: string;
  /**
   * Who did it.
   */
  by: Author;
  /**
   * The event type the line comes from.
   */
  kind: KnownEvent['type'];
  /**
   * The line text.
   */
  text: string;
  /**
   * The line as a person reads it on the studio page: takes, versions and notes by their names
   * (`clip-1 take 2`, `clip-2 v1`, a note by its first words) in place of their ids. Absent when
   * the line names no id. `text` keeps the ids, which an agent needs.
   */
  named?: string;
  /**
   * The reason the agent gave, for a `say` line.
   */
  why?: string;
}

/**
 * One deliverable version.
 */
export interface VersionEntry {
  /**
   * The version number.
   */
  version: number;
  /**
   * The asset of that version.
   */
  asset: string;
  /**
   * When it was added.
   */
  at: string;
}

/**
 * One delivered file: the final file of a deliverable for a platform.
 */
export interface DeliveryEntry {
  /**
   * The asset of the delivered file.
   */
  asset: string;
  /**
   * The `deliver/` folder of the file: the platform preset it was made for, such as `reels`, the
   * presets of `platforms` joined with `+` (`reels+shorts+tiktok`), or the folder of a file with
   * no preset (`master`, `subtitles`, `rights`).
   */
  platform: string;
  /**
   * The platform presets the one file serves, when it serves more than one (their specs are the
   * same, so `deliver.platform --platform tiktok,reels,shorts` writes one file). Absent for a
   * file of one preset or folder: it serves `platform` (see `servedPlatforms`).
   */
  platforms?: string[];
  /**
   * The deliverable it is the final file of.
   */
  deliverable: string;
  /**
   * When it was added.
   */
  at: string;
  /**
   * Set when a later delivery of the same deliverable replaced it in `deliver/`: the asset of
   * that delivery, the path the studio moved this file to, and when. A superseded file is no
   * longer part of the delivered set.
   */
  superseded?: { by: string; path: string; at: string };
}

/**
 * The platform of a delivered rights log (`deliver/rights/`): a list of the delivered work, not
 * a work of its own.
 */
export const RIGHTS_LOG_PLATFORM = 'rights';

/**
 * The delivered files that are part of the delivered set now: every delivery that no later
 * delivery superseded, in the order they were added.
 */
export function currentDeliveries(state: Pick<RunState, 'deliveries'>): DeliveryEntry[] {
  return state.deliveries.filter((entry) => entry.superseded === undefined);
}

/**
 * The platforms one delivered file serves: its `platforms`, or its `platform` alone.
 */
export function servedPlatforms(entry: Pick<DeliveryEntry, 'platform' | 'platforms'>): string[] {
  return entry.platforms ?? [entry.platform];
}

/**
 * The kinds of file `deliver.file` delivers, with the `deliver/` folder each goes to.
 */
export const FILE_KINDS = {
  video: 'master',
  audio: 'audio',
  image: 'images',
  subtitles: 'subtitles',
  archive: 'archive',
  rights: 'rights',
} as const;

/**
 * The platforms of a delivered file in words for the user: none for a file with no preset, whose
 * `platform` is only its folder.
 */
export function platformNames(entry: Pick<DeliveryEntry, 'platform' | 'platforms'>): string[] {
  const folders: readonly string[] = Object.values(FILE_KINDS);
  return servedPlatforms(entry).filter((platform) => !folders.includes(platform));
}

/**
 * What a delivered file is, in words: `delivered for reels, shorts`, or `delivered`.
 */
export function deliveredWords(entry: Pick<DeliveryEntry, 'platform' | 'platforms'>): string {
  const names = platformNames(entry);
  return names.length === 0 ? 'delivered' : `delivered for ${names.join(', ')}`;
}

/**
 * The `deliver/` folder of one file that serves several platform presets: their names in
 * alphabetical order joined with `+` (`reels+shorts+tiktok`), so the same set always names the
 * same folder, whatever order the agent gave it in. One preset is its own folder.
 */
export function platformsFolder(platforms: readonly string[]): string {
  return [...new Set(platforms)].sort().join('+');
}

/**
 * The project path of a delivered file now: `deliver/<platform>/<deliverable><ext>`, or the
 * path under `deliver/superseded/` when a later delivery replaced it.
 */
export function deliveryFilePath(entry: DeliveryEntry, ext: string): string {
  return entry.superseded?.path ?? deliveredPath(entry, ext);
}

/**
 * Where a delivered file goes when a later version of its deliverable replaces it:
 * `deliver/superseded/<deliverable>.<asset><ext>`. The asset id keeps every superseded file
 * apart, so the move never replaces a file.
 */
export function supersededPath(
  { deliverable, asset }: { deliverable: string; asset: string },
  ext: string,
): string {
  return `deliver/superseded/${deliverable}.${asset}${ext.toLowerCase()}`;
}

/**
 * One delivered file that the upload add-on posted to a platform: the `upload.done` data and
 * when it was recorded.
 */
export type UploadEntry = EventDataOf<'upload.done'> & {
  /**
   * When the platform took it.
   */
  at: string;
};

/**
 * The project path of the final file of a deliverable for a platform:
 * `deliver/<platform>/<deliverable><ext>`, where `ext` is the extension of the made file with
 * its dot (`.mp4`), in lower case.
 */
export function deliveredPath(
  { platform, deliverable }: { platform: string; deliverable: string },
  ext: string,
): string {
  return `deliver/${platform}/${deliverable}${ext.toLowerCase()}`;
}

/**
 * A lesson written to a craft layer in the run (`lesson.add`), and whether the user moved it to
 * the studio home later (`lesson.promote`).
 */
export type LessonState = EventDataOf<'lesson.add'> & {
  /**
   * Who wrote it.
   */
  by: Author;
  /**
   * When it was written.
   */
  at: string;
  /**
   * True after the user moved the project lesson to the studio home.
   */
  promoted: boolean;
};

/**
 * A piece of work that is under way: the `work.start` data (work, tool, title, part, owner) and
 * when it started.
 */
export type WorkState = EventDataOf<'work.start'> & {
  /**
   * When it started.
   */
  at: string;
};

/**
 * A piece of work that failed, or whose process ended without a word.
 */
export type BrokenWork = Omit<WorkState, 'owner'> & {
  /**
   * How it ended.
   */
  outcome: 'failed' | 'lost';
  /**
   * Why, in a few words.
   */
  reason?: string;
  /**
   * When it ended.
   */
  endedAt: string;
  /**
   * True once newer work or a newer file for the same part came (for work with no part, newer
   * work with none, or a newer run of the same tool): it is then history, and says nothing about
   * the part now.
   */
  settled: boolean;
};

/**
 * An early result the agent showed: the `output.show` data (an asset or a text, part, title).
 */
export type ShownOutput = EventDataOf<'output.show'> & {
  /**
   * When it was shown.
   */
  at: string;
  /**
   * The 0-based index of its event in the run, to order it against the files.
   */
  index: number;
};

/**
 * What a piece of work is, in one plain line: its words, and `for <part>` unless they name the
 * part already. `name` is what the reader calls the part.
 */
export function workText({ title, part }: Pick<WorkState, 'title' | 'part'>, name = part): string {
  const words = title ?? 'Work';
  return name === undefined || words.toLowerCase().includes(name.toLowerCase())
    ? words
    : `${words} for ${name}`;
}

/**
 * How a broken piece of work ended, to follow its `workText`.
 */
export function brokenText({ outcome, reason }: Pick<BrokenWork, 'outcome' | 'reason'>): string {
  const how = outcome === 'lost' ? 'stopped' : 'failed';
  return reason === undefined ? how : `${how}: ${reason}`;
}

/**
 * The state of a run, computed from its events only.
 */
export interface RunState {
  /**
   * The run id of the first event, or null before any event.
   */
  run: string | null;
  /**
   * The run title from `run.start`.
   */
  title: string | null;
  /**
   * The job size.
   */
  size: Size | null;
  /**
   * The budget in US dollars, or null before `run.start` and in a snapshot that hides it.
   */
  budgetUsd: number | null;
  /**
   * What the workflow calls the parts of the job, or null when the log does not say.
   */
  partName: PartName | null;
  /**
   * The words of the workflow for the step at the current stage: its name and what the user sees
   * from it. Null when the log does not say.
   */
  step: { name: string; expect?: string } | null;
  /**
   * Whether something from the current stage can be seen on the page: a document, a take, a
   * version, a delivered file or a shown result that came since the run entered it.
   */
  stageShown: boolean;
  /**
   * The workflow name.
   */
  workflow: string | null;
  /**
   * The gate preset, and the gates the user set one by one since that preset.
   */
  gates: { preset: GatePreset | null; modes: Record<string, GateMode> };
  /**
   * The current stage.
   */
  stage: Stage | null;
  /**
   * Every stage entered, in order.
   */
  stages: Stage[];
  /**
   * Gates that wait for an answer, in the order they opened.
   */
  openGates: OpenGate[];
  /**
   * Answered gates, in the order they were answered.
   */
  resolvedGates: ResolvedGate[];
  /**
   * Spend: the settled total, the sum of open reservations, and each call.
   */
  spend: { settledUsd: number; reservedUsd: number; byCall: Record<string, SpendCall> };
  /**
   * The latest locked promise, or null before the first `promise.lock`.
   */
  promise: PromiseLock | null;
  /**
   * The number of swaps: locks that changed any field of the promise before them.
   */
  promiseSwaps: number;
  /**
   * The 0-based index of the latest swap event in the run, or null when there was no swap.
   */
  lastSwapIndex: number | null;
  /**
   * Each asset added in the run and its status.
   */
  assets: Record<string, AssetStatus>;
  /**
   * The file hash (`sha256:<hex>`) of each asset, from its first `asset.add`. An asset added
   * before the event carried a hash has none here; its record's hash stands in.
   */
  assetHashes: Record<string, string>;
  /**
   * The hash of the preview the page plays in place of an asset's file, from its first
   * `asset.add`, for the assets that have one.
   */
  previewHashes: Record<string, string>;
  /**
   * The takes of each slot (a shot or an output): asset ids in the order they were added.
   */
  slots: Record<string, string[]>;
  /**
   * Picked asset ids, in the order they were added.
   */
  picked: string[];
  /**
   * Rejected asset ids, in the order they were added.
   */
  rejected: string[];
  /**
   * The versions of each deliverable, in the order they were added.
   */
  versions: Record<string, VersionEntry[]>;
  /**
   * The delivered files, in the order they were added.
   */
  deliveries: DeliveryEntry[];
  /**
   * The files the upload add-on posted to a platform, in the order the platform took them.
   */
  uploads: UploadEntry[];
  /**
   * The latest result of each check, by check id.
   */
  checks: Record<string, CheckResult>;
  /**
   * The number of checks per latest verdict.
   */
  checkCounts: Record<CheckVerdict, number>;
  /**
   * The review notes, by note id.
   */
  notes: Record<string, NoteState>;
  /**
   * The review round, from 1: each `notes` answer at the final gate closes a round with the
   * notes pinned in it, and the next round starts.
   */
  reviewRound: number;
  /**
   * The plan the user approved at the latest passing storyboard answer, or null before one.
   */
  plan: LockedPlan | null;
  /**
   * The latest version of each composed block, by block id.
   */
  docs: Record<string, DocState>;
  /**
   * The lessons written in the run, oldest first.
   */
  lessons: LessonState[];
  /**
   * The work under way, by work id, in the order it started. Empty once the run ended or stopped.
   */
  work: Record<string, WorkState>;
  /**
   * The work that failed or whose process died while the run went on, oldest first.
   */
  brokenWork: BrokenWork[];
  /**
   * The early results the agent showed, oldest first.
   */
  shown: ShownOutput[];
  /**
   * The feed, oldest first.
   */
  feed: FeedItem[];
  /**
   * True after `run.pause`, until `run.resume`.
   */
  paused: boolean;
  /**
   * Who paused the run, or null when it is not paused. A later pause by a stronger author (the
   * user or the studio over the agent) takes over, so the agent cannot re-pause a user's pause
   * and then resume it.
   */
  pausedBy: Author | null;
  /**
   * True after `run.stop`.
   */
  stopped: boolean;
  /**
   * True after `run.end`, until a `run.reopen`.
   */
  ended: boolean;
  /**
   * True when the user raised the budget from $0 while the run was ended: the automatic passes of
   * the gates that guard money then expire when the run opens again (see `expireFreePasses` in
   * `rules/gates.ts`). Only that reopen clears it.
   */
  expireAtReopen: boolean;
  /**
   * The assets with a light preview that the run held at its latest `run.end`: the ProRes
   * intermediates whose own files `mycs end` removes. Empty before the first end.
   */
  endedIntermediates: string[];
  /**
   * The user's note that opened the run again after its latest end, or null on a run that is ended
   * or never ended.
   */
  reopened: { note: string; at: string } | null;
  /**
   * The 0-based index of the last applied event, or -1 before any event.
   */
  lastIndex: number;
  /**
   * The id of the last applied event.
   */
  lastEventId: string | null;
  /**
   * The number of events with a type this version does not know.
   */
  unknownEvents: number;
}

/**
 * Returns the state of a run before any event.
 */
export function emptyRunState(): RunState {
  return {
    run: null,
    title: null,
    size: null,
    budgetUsd: null,
    partName: null,
    step: null,
    stageShown: false,
    workflow: null,
    gates: { preset: null, modes: {} },
    stage: null,
    stages: [],
    openGates: [],
    resolvedGates: [],
    spend: { settledUsd: 0, reservedUsd: 0, byCall: {} },
    promise: null,
    promiseSwaps: 0,
    lastSwapIndex: null,
    assets: {},
    assetHashes: {},
    previewHashes: {},
    slots: {},
    picked: [],
    rejected: [],
    versions: {},
    deliveries: [],
    uploads: [],
    checks: {},
    checkCounts: { pass: 0, fail: 0, not_run: 0 },
    notes: {},
    reviewRound: 1,
    plan: null,
    docs: {},
    lessons: [],
    work: {},
    brokenWork: [],
    shown: [],
    feed: [],
    paused: false,
    pausedBy: null,
    stopped: false,
    ended: false,
    expireAtReopen: false,
    endedIntermediates: [],
    reopened: null,
    lastIndex: -1,
    lastEventId: null,
    unknownEvents: 0,
  };
}
