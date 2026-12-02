import type {
  AssetStatus,
  Author,
  BlockType,
  CheckKind,
  CheckVerdict,
  GateMode,
  GatePreset,
  KnownEvent,
  Size,
  Stage,
} from './schema/event.js';

/**
 * A gate that waits for an answer.
 */
export interface OpenGate {
  /**
   * The gate name, for example `pilot-take`.
   */
  gate: string;
  /**
   * The question the user sees.
   */
  title: string;
  /**
   * More text under the title, when there is some.
   */
  detail?: string;
  /**
   * The asset the gate is about, when there is one.
   */
  asset?: string;
  /**
   * The answers the user can pick.
   */
  options: string[];
  /**
   * When the gate opened.
   */
  at: string;
}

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
   * When the gate was answered.
   */
  at: string;
  /**
   * The 0-based index of the answer event in the run, to order it against other events.
   */
  index: number;
}

/**
 * The promise fixed at W1: what the run will make and with which provider and model.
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
}

/**
 * The latest result of one check.
 */
export interface CheckResult {
  /**
   * The check id.
   */
  id: string;
  /**
   * The checked asset, when there is one.
   */
  asset?: string;
  /**
   * Who or what made the check.
   */
  kind: CheckKind;
  /**
   * The check name.
   */
  name: string;
  /**
   * The measured metric, when there is one.
   */
  metric?: string;
  /**
   * The measured value.
   */
  value?: number | string;
  /**
   * The threshold the value was held against.
   */
  threshold?: number | string;
  /**
   * The verdict.
   */
  verdict: CheckVerdict;
  /**
   * A path to the evidence.
   */
  evidence?: string;
  /**
   * When the result was recorded.
   */
  at: string;
  /**
   * The 0-based index of the check event in the run, to order it against other events.
   */
  index: number;
}

/**
 * A review note with the answers to it.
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
   * The answers, oldest first.
   */
  answers: { text: string; by: Author; at: string }[];
}

/**
 * The latest version of one composed block.
 */
export interface DocState {
  /**
   * The block type.
   */
  block: BlockType;
  /**
   * The block id.
   */
  id: string;
  /**
   * The block title.
   */
  title?: string;
  /**
   * The block body, as the agent wrote it.
   */
  body: unknown;
  /**
   * Who wrote it.
   */
  by: Author;
  /**
   * When it was written.
   */
  at: string;
}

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
   * The budget in US dollars.
   */
  budgetUsd: number | null;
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
   * The latest version of each composed block, by block id.
   */
  docs: Record<string, DocState>;
  /**
   * The feed, oldest first.
   */
  feed: FeedItem[];
  /**
   * True after `run.pause`, until `run.resume`.
   */
  paused: boolean;
  /**
   * True after `run.stop`.
   */
  stopped: boolean;
  /**
   * True after `run.end`.
   */
  ended: boolean;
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
    slots: {},
    picked: [],
    rejected: [],
    versions: {},
    checks: {},
    checkCounts: { pass: 0, fail: 0, not_run: 0 },
    notes: {},
    docs: {},
    feed: [],
    paused: false,
    stopped: false,
    ended: false,
    lastIndex: -1,
    lastEventId: null,
    unknownEvents: 0,
  };
}
