import {
  type AssetRecord,
  type BlockType,
  type CheckResult,
  type OpenGate,
  type RunState,
  type Stage,
  type StudioEvent,
  isKnownEvent,
  isPassingAnswer,
  rowLength,
  storyboardBody,
} from '../../../src/core/pure.js';
import { ACCEPT_LABEL } from '../model/run-view.js';
import { type DeliveryRow, deliveryRows, durationOf, timeText } from './model.js';

/*
 * What a gate decides, and what changed after the user decided: the facts the centre shows while
 * a gate waits, and the "changed after you approved" mark of an answered gate. All derived from
 * the run's events and records.
 */

/**
 * What an open gate decides, so the centre can show it next to the answers:
 *
 * - `versions`: the latest version of each deliverable (the `final` and `version` gates);
 * - `asset`: one asset the gate names (`gate open --asset`, such as a pilot take);
 * - `blocks`: the composed blocks of these types (the plan of the `storyboard` gate, the
 *   concepts of `concept-and-budget`, the brief of `brief`);
 * - null: a gate with nothing of its own to show.
 */
export type GateSubject =
  | { kind: 'versions' }
  | { kind: 'asset'; asset: string }
  | { kind: 'blocks'; types: BlockType[] }
  | null;

const GATE_BLOCKS: Partial<Record<string, BlockType>> = {
  brief: 'brief',
  'concept-and-budget': 'concepts',
  storyboard: 'storyboard',
};

/**
 * What an open gate decides (see `GateSubject`).
 */
export function gateSubject(open: Pick<OpenGate, 'gate' | 'asset'>): GateSubject {
  if (open.gate === 'final' || open.gate === 'version') return { kind: 'versions' };
  if (open.asset !== undefined) return { kind: 'asset', asset: open.asset };
  const type = GATE_BLOCKS[open.gate];
  return type === undefined ? null : { kind: 'blocks', types: [type] };
}

/**
 * The facts of one media asset that a gate decides on: the file and its measured length.
 */
export interface MediaFacts {
  /**
   * The asset id.
   */
  asset: string;
  /**
   * The asset record, or undefined while the stream has not sent it yet.
   */
  record: AssetRecord | undefined;
  /**
   * The length in seconds from its `duration` check, or null when none was measured.
   */
  durationS: number | null;
}

/**
 * The media facts of one asset.
 */
export function mediaFacts(
  state: RunState,
  assets: readonly AssetRecord[],
  asset: string,
): MediaFacts {
  return {
    asset,
    record: assets.find((record) => record.id === asset),
    durationS: durationOf(state, asset),
  };
}

/**
 * One deliverable at the final gate: its latest version with the file, the checks and what
 * blocks it.
 */
export type DeliverableCard = DeliveryRow & MediaFacts;

/**
 * One card per deliverable: its latest version, the media facts of that version, its checks and
 * the checks that block its delivery (the same rule as `mycs end`).
 */
export function deliverableCards(
  state: RunState,
  assets: readonly AssetRecord[],
): DeliverableCard[] {
  return deliveryRows(state).map((row) => ({ ...row, ...mediaFacts(state, assets, row.asset) }));
}

/**
 * Says in plain words why a check blocks delivery and what unblocks it.
 */
export function blockerText(check: CheckResult): string {
  const evidence = check.evidence === undefined ? '' : ` (${check.evidence})`;
  return check.verdict === 'fail'
    ? `${check.name} failed${evidence}: it needs a fix and a new version.`
    : `${check.name} did not run${evidence}: “${ACCEPT_LABEL}” ships it without this check.`;
}

/**
 * One block whose body changed after a user answer passed the gate that approved it.
 */
export interface BlockChange {
  /**
   * The block id.
   */
  id: string;
  /**
   * The block type.
   */
  block: BlockType;
  /**
   * The latest title, or the id.
   */
  title: string;
  /**
   * The body the user approved: the latest version before the answer.
   */
  before: unknown;
  /**
   * The latest body.
   */
  after: unknown;
  /**
   * When the latest version was written.
   */
  at: string;
}

/**
 * A passing user answer whose subject changed after it.
 */
export interface ApprovalChange {
  /**
   * The gate.
   */
  gate: string;
  /**
   * The stage the gate was asked in, or null before the first stage.
   */
  stage: Stage | null;
  /**
   * When the user answered.
   */
  at: string;
  /**
   * The blocks that changed, in the order they were first written.
   */
  blocks: BlockChange[];
}

interface Put {
  index: number;
  stage: Stage | null;
  block: BlockType;
  title: string | undefined;
  body: unknown;
  at: string;
}

interface Answer {
  gate: string;
  index: number;
  stage: Stage | null;
  at: string;
}

/**
 * The gate answers whose subject changed after them. The subject of an answer is the blocks the
 * agent wrote in the stage the gate was asked in, before the answer. For each gate only the
 * latest passing answer by the user counts (a new answer approves the change), and a block
 * counts as changed when its latest body differs from the body at that answer.
 */
export function approvalChanges(events: readonly StudioEvent[]): ApprovalChange[] {
  let stage: Stage | null = null;
  const asked = new Map<string, Stage | null>();
  const answers = new Map<string, Answer>();
  const puts = new Map<string, Put[]>();
  events.forEach((event, index) => {
    if (!isKnownEvent(event)) return;
    if (event.type === 'stage.enter') stage = event.data.stage;
    else if (event.type === 'gate.open') asked.set(event.data.gate, stage);
    else if (event.type === 'doc.put') {
      const { id, block, title, body } = event.data;
      const list = puts.get(id) ?? [];
      list.push({ index, stage, block, title, body, at: event.at });
      puts.set(id, list);
    } else if (
      event.type === 'gate.resolve' &&
      event.by === 'user' &&
      isPassingAnswer(event.data.answer)
    ) {
      const gate = event.data.gate;
      const where = asked.has(gate) ? (asked.get(gate) ?? null) : stage;
      answers.set(gate, { gate, index, stage: where, at: event.at });
    }
  });
  const changes: ApprovalChange[] = [];
  for (const answer of [...answers.values()].sort((a, b) => a.index - b.index)) {
    const blocks: BlockChange[] = [];
    for (const [id, list] of puts) {
      const approved = list.findLast((put) => put.index < answer.index);
      const latest = list.at(-1)!;
      const inSubject = list.some((put) => put.index < answer.index && put.stage === answer.stage);
      if (!inSubject || approved === undefined || latest.index < answer.index) continue;
      if (JSON.stringify(approved.body) === JSON.stringify(latest.body)) continue;
      blocks.push({
        id,
        block: latest.block,
        title: latest.title ?? id,
        before: approved.body,
        after: latest.body,
        at: latest.at,
      });
    }
    if (blocks.length > 0) {
      changes.push({ gate: answer.gate, stage: answer.stage, at: answer.at, blocks });
    }
  }
  return changes;
}

/**
 * One field of a plan row that changed: its name and its text before and after.
 */
export interface FieldChange {
  /**
   * `time` (in and out), `title`, `hook`, `why` or `crop`.
   */
  field: string;
  /**
   * The text before.
   */
  before: string;
  /**
   * The text after.
   */
  after: string;
}

/**
 * One plan row that changed: added, removed, or with changed fields.
 */
export interface RowChange {
  /**
   * The row id.
   */
  id: string;
  /**
   * The row title (the latest one).
   */
  title: string;
  /**
   * The fields that changed; for an added or removed row, `time` with `not in the plan` on the
   * missing side.
   */
  fields: FieldChange[];
}

type Row = ReturnType<typeof storyboardBody.parse>['rows'][number];

/**
 * The times and the length of a plan row, or nothing for a row with no times.
 */
export function rowTimes(row: Row): string {
  const length = rowLength(row);
  if (length === null) return '';
  return `${timeText(row.in_s!)}–${timeText(row.out_s!)} · ${length.toFixed(1)} s`;
}

const ROW_FIELDS: readonly [string, (row: Row) => string][] = [
  ['time', (row) => rowTimes(row) || 'no times'],
  ['title', (row) => row.title],
  ['hook', (row) => row.hook ?? 'none'],
  ['why', (row) => row.why ?? 'none'],
  ['file', (row) => row.deliverable ?? 'none'],
  ['crop', (row) => (row.crop_x === undefined ? 'centre' : `x ${row.crop_x}`)],
];

/**
 * The rows of a plan (a `storyboard` body) that changed between two versions, in the order of
 * the new version, then the removed rows. Null when either body is not a plan.
 */
export function rowChanges(before: unknown, after: unknown): RowChange[] | null {
  const old = storyboardBody.safeParse(before);
  const now = storyboardBody.safeParse(after);
  if (!old.success || !now.success) return null;
  const gone = 'not in the plan';
  const changes: RowChange[] = [];
  for (const row of now.data.rows) {
    const was = old.data.rows.find((entry) => entry.id === row.id);
    const fields = ROW_FIELDS.flatMap(([field, text]) => {
      const next = text(row);
      const prior = was === undefined ? gone : text(was);
      if (prior === next || (was === undefined && field !== 'time')) return [];
      return [{ field, before: prior, after: next }];
    });
    if (fields.length > 0) changes.push({ id: row.id, title: row.title, fields });
  }
  for (const row of old.data.rows) {
    if (now.data.rows.some((entry) => entry.id === row.id)) continue;
    const time = ROW_FIELDS[0]![1](row);
    changes.push({
      id: row.id,
      title: row.title,
      fields: [{ field: 'time', before: time, after: gone }],
    });
  }
  return changes;
}
