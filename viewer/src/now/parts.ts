import {
  type AssetRecord,
  type AssetType,
  type BlockBodyOf,
  type CheckResult,
  type DeliveryEntry,
  RIGHTS_LOG_PLATFORM,
  type RunState,
  type StudioEvent,
  currentDeliveries,
  deliverablesInPlanOrder,
  deliveredWords,
  isKnownEvent,
  outdatedDeliveries,
  rowLength,
  sheetGrid,
  storyboardBody,
} from '../../../src/core/pure.js';
import { durationIn, madeFrom, orderSlots, pictureSizeIn } from '../centre/model.js';
import { isMotionPreview } from '../review/motion.js';
import { type RunFacts, type Verdict, factsOf, reasonOf } from './facts.js';
import { type PartWork, partWork } from './work.js';

/**
 * The parts of a job: the finished files it makes and the shots of those files, each with its
 * files, how it does and what the page can show of it.
 *
 * @module
 */

/**
 * How a part does.
 *
 * - `todo`: nothing is made for it (yet);
 * - `rejected`: every file made for it was rejected;
 * - `drafted`: it has a file, and no review covers that file;
 * - `passed`: the review of its current file passed, or the user approved it at the final gate;
 * - `fix`: its current file failed a review or another check, or the user pinned a note on it;
 * - `fixed`: its current file came after such a review or note, and waits for a review;
 * - `ready`: the job is finished and it has a file;
 * - `delivered`: the job is finished and its file was delivered;
 * - `inside`: a shot of a finished file that exists, with no file of its own.
 */
export type PartState =
  'todo' | 'rejected' | 'drafted' | 'passed' | 'fix' | 'fixed' | 'ready' | 'delivered' | 'inside';

/**
 * One file made for a part: a version, a take or a delivered file.
 */
export interface PartOutput {
  /**
   * The asset id.
   */
  asset: string;
  /**
   * What it is, in words: `v3`, `take 2`, `picked file` or `delivered for reels`.
   */
  name: string;
  /**
   * When it came.
   */
  at: string;
  /**
   * The 0-based index of its event in the run, to order it against the checks.
   */
  index: number;
  /**
   * Its asset record, or undefined while the stream has not sent it yet.
   */
  record: AssetRecord | undefined;
}

/**
 * One frame on a contact sheet: the sheet, its grid and the place of the frame.
 */
export interface SheetFrame {
  /**
   * The contact sheet.
   */
  record: AssetRecord;
  /**
   * The frames on one row.
   */
  columns: number;
  /**
   * The rows.
   */
  rows: number;
  /**
   * The 0-based column of the frame.
   */
  column: number;
  /**
   * The 0-based row of the frame.
   */
  row: number;
}

/**
 * The newest file of a part that the page can show or play.
 */
export interface PartView {
  /**
   * The file.
   */
  output: PartOutput;
  /**
   * Its record.
   */
  record: AssetRecord;
  /**
   * A frame of the video on a contact sheet made from it, or null when there is no such sheet
   * (the page then shows a frame of the video itself).
   */
  sheet: SheetFrame | null;
  /**
   * A single picture made from the file (a frame of a video, a still of a 3D model), or null.
   */
  still: AssetRecord | null;
  /**
   * The width of its picture divided by its height, or null when no check measured it.
   */
  aspect: number | null;
  /**
   * Its length in seconds, or null when no check measured it.
   */
  durationS: number | null;
}

/**
 * One part of the job: a finished file it makes, or a shot of one.
 */
export interface NowPart {
  /**
   * The plan row, deliverable or slot id.
   */
  id: string;
  /**
   * Its title in the plan, or its id in words.
   */
  title: string;
  /**
   * True for a picked file with no slot and no version, which no plan names.
   */
  loose: boolean;
  /**
   * The finished file a shot belongs to, when its plan row names one, else null.
   */
  file: string | null;
  /**
   * What the workflow of the job calls it, or null for a part that is no plan row or slot, and in
   * a log that does not say.
   */
  noun: Noun | null;
  /**
   * Its short name in a grid: the number of a numbered series (`clip-01` is `01`), else null.
   */
  number: string | null;
  /**
   * How it does.
   */
  state: PartState;
  /**
   * The state in words, with the review score when there is one.
   */
  stateText: string;
  /**
   * Why it needs a fix, in the words of the check, or null.
   */
  reason: string | null;
  /**
   * Where it starts in the finished file, in seconds, or null when the plan gives no such time.
   */
  startS: number | null;
  /**
   * Where it ends, in seconds, or null.
   */
  endS: number | null;
  /**
   * Its files, oldest first.
   */
  outputs: PartOutput[];
  /**
   * Its current file: the newest one that is not rejected, or null.
   */
  current: PartOutput | null;
  /**
   * What the page shows of it, or null when nothing of it can be shown.
   */
  view: PartView | null;
  /**
   * Says that the picture is of an older file than the current one, or of an early result, or
   * null.
   */
  viewNote: string | null;
  /**
   * What the work records say of it now, next to its state, or null.
   */
  work: PartWork | null;
}

/**
 * What a part is called, for one and for many.
 */
export interface Noun {
  /**
   * For one: `clip`.
   */
  one: string;
  /**
   * For many: `clips`.
   */
  many: string;
}

/**
 * The finished files of a job, their shots, and what both are called.
 */
export interface Parts {
  /**
   * The finished files the job makes.
   */
  files: NowPart[];
  /**
   * The shots of those files; empty when each plan row is a file of its own.
   */
  pieces: NowPart[];
  /**
   * True when the files are one work: a single file, or one video in several sizes that share
   * their shots.
   */
  oneWork: boolean;
  /**
   * What the view looks up by asset.
   */
  facts: RunFacts;
  /**
   * What the files are called.
   */
  fileNoun: Noun;
  /**
   * What the shots are called.
   */
  pieceNoun: Noun;
}

/**
 * What the Now view is read from.
 */
export interface NowInput {
  /**
   * The live run state.
   */
  state: RunState;
  /**
   * The events of the run, oldest first.
   */
  events: readonly StudioEvent[];
  /**
   * Every asset record of the project.
   */
  assets: readonly AssetRecord[];
  /**
   * Whether the page has the file of an asset (a snapshot leaves some out). Every file when left
   * out.
   */
  hasFile?: (asset: string) => boolean;
  /**
   * True on a shared page, where the reader is not the user of the studio.
   */
  guest?: boolean;
}

/**
 * The full name of a part: its number in a series, if it has one, and its title.
 */
export function fullName({ number, title }: Pick<NowPart, 'number' | 'title'>): string {
  return number === null ? title : `${number} ${title}`;
}

/**
 * How a part does, with what the work records say of it now.
 */
export function statusText({ stateText, work }: Pick<NowPart, 'stateText' | 'work'>): string {
  return work === null ? stateText : `${stateText}. ${work.text}`;
}

/**
 * True for a part with a file, or an early result, to open.
 */
export function canOpen(part: Pick<NowPart, 'outputs' | 'view'>): boolean {
  return part.outputs.length > 0 || part.view !== null;
}

/**
 * The aspect for the tiles of a grid: the one all its pictures share, else 1 (a square that holds
 * each picture whole). Files of one job may differ by a pixel, so a small difference counts as
 * the same. Very wide or tall pictures keep a tile that fits a grid.
 */
export function tileAspect(aspects: readonly number[]): number {
  const [first] = aspects;
  if (first === undefined) return 1;
  const shared = aspects.every((aspect) => Math.abs(aspect / first - 1) < 0.03);
  return shared ? Math.min(16 / 9, Math.max(9 / 16, first)) : 1;
}

/**
 * A number of things in words: `1 clip`, `3 clips`.
 */
export function countText(count: number, noun: Noun): string {
  return `${count} ${count === 1 ? noun.one : noun.many}`;
}

/**
 * The parts that have a file that was not rejected.
 */
export function madeParts(parts: readonly NowPart[]): NowPart[] {
  return parts.filter((part) => part.outputs.length > 0 && part.state !== 'rejected');
}

/**
 * The finished files that the progress of the job is measured by: those that are planned or have
 * versions, or the picked files with neither when the job has no other.
 */
export function mainFiles(files: readonly NowPart[]): readonly NowPart[] {
  const named = files.filter((part) => !part.loose);
  return named.length > 0 ? named : files;
}

/**
 * True once a planned or versioned finished file was made, also when it was rejected since: from
 * then on the job is about that file, and its shots are in it.
 */
export function hasFinishedFile(files: readonly NowPart[]): boolean {
  return files.some((part) => !part.loose && part.outputs.length > 0);
}

/**
 * The number of parts in one of the states.
 */
export function countState(parts: readonly NowPart[], ...states: PartState[]): number {
  return parts.filter((part) => states.includes(part.state)).length;
}

/*
 * One planned or found part before its files are read.
 */
interface Spec {
  id: string;
  title: string | null;
  startS: number | null;
  endS: number | null;
  file: string | null;
  /*
   * True for a plan row, and for a slot of a job with no plan: a part as the workflow names it.
   */
  row: boolean;
}

const bare = (id: string, row = false): Spec => ({
  ...{ id, row },
  title: null,
  startS: null,
  endS: null,
  file: null,
});

/**
 * An id in words: `hero-shot` reads `Hero shot`.
 */
export function words(id: string): string {
  const text = id.replace(/[-_]+/g, ' ').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/*
 * The word and the numbers of a numbered series of ids (`clip-01`, `clip-02`), or null when the
 * ids are no such series. A single letter (`s1`) is no word.
 */
function seriesOf(ids: readonly string[]): { word: string; numbers: string[] } | null {
  const matches = ids.map((id) => /^([a-z]{3,})[-_]?(\d+)$/i.exec(id));
  const word = matches[0]?.[1]?.toLowerCase();
  if (word === undefined || matches.some((match) => match?.[1]?.toLowerCase() !== word)) {
    return null;
  }
  return { word, numbers: matches.map((match) => match![2]!) };
}

/**
 * What a media type is called.
 */
export const TYPE_NOUN: Partial<Record<AssetType, Noun>> = {
  video: { one: 'video', many: 'videos' },
  image: { one: 'picture', many: 'pictures' },
  audio: { one: 'sound', many: 'sounds' },
  model3d: { one: '3D model', many: '3D models' },
};

/*
 * What the parts are called: the word of their numbered ids, else the word of the workflow when
 * all are parts it names, else the fallback.
 */
function nounOf(parts: readonly NowPart[], fallback: Noun): Noun {
  const series = seriesOf(parts.map((part) => part.id));
  if (series !== null) return { one: series.word, many: `${series.word}s` };
  return (parts.every((part) => part.noun) ? parts[0]?.noun : null) ?? fallback;
}

/**
 * What finished files are called: the word of their numbered ids or of the workflow, else their
 * media type when they all share one, else files.
 */
export function fileNounOf(files: readonly NowPart[]): Noun {
  return nounOf(files, typeNoun(files) ?? { one: 'file', many: 'files' });
}

/*
 * What finished files are called by their media type, when they all share one. An early result (a
 * still of a film) does not tell the type of the file.
 */
function typeNoun(files: readonly NowPart[]): Noun | undefined {
  const types = new Set(
    files.flatMap(({ outputs, view }) =>
      view === null || outputs.length === 0 ? [] : view.record.type,
    ),
  );
  const [only] = types;
  return types.size === 1 && only !== undefined ? TYPE_NOUN[only] : undefined;
}

/*
 * The files of each deliverable (versions) and slot (takes), oldest first, and the files that were
 * added with neither. A take recorded as a version is one file, under its version name.
 */
function outputsById(
  events: readonly StudioEvent[],
  { byId }: RunFacts,
): { made: Map<string, PartOutput[]>; loose: Map<string, PartOutput> } {
  const made = new Map<string, PartOutput[]>();
  const loose = new Map<string, PartOutput>();
  const takes = new Map<string, number>();
  events.forEach((event, index) => {
    if (!isKnownEvent(event)) return;
    const output = (asset: string, name: string): PartOutput => ({
      ...{ asset, name, index },
      at: event.at,
      record: byId.get(asset),
    });
    const add = (id: string, asset: string, name: string) => {
      const list = (made.get(id) ?? []).filter((entry) => entry.asset !== asset);
      made.set(id, [...list, output(asset, name)]);
      loose.delete(asset);
    };
    if (event.type === 'version.add') {
      add(event.data.deliverable, event.data.asset, `v${event.data.version}`);
    } else if (event.type === 'asset.add') {
      const { asset, slot, deliver } = event.data;
      if (slot !== undefined) {
        const n = (takes.get(slot) ?? 0) + 1;
        takes.set(slot, n);
        add(slot, asset, `take ${n}`);
      } else if (deliver === undefined) loose.set(asset, output(asset, 'picked file'));
    }
  });
  return { made, loose };
}

/**
 * Finds the part a delivered file is a copy of: the part it was made from, through any step
 * between them, when both are of one media type. Any other delivered file (a still of a clip) is
 * a file of its own, under its deliverable name. Null for a file that goes with the work and is
 * none itself (the rights log, subtitles, an archive).
 */
export function deliveredTo(
  facts: RunFacts,
  parts: Pick<Parts, 'files' | 'pieces'>,
): (entry: DeliveryEntry) => string | null {
  const all = [...parts.pieces, ...parts.files];
  const owner = new Map(
    all.flatMap((part) => part.outputs.map((output) => [output.asset, part.id] as const)),
  );
  const byName = new Map(all.map((part) => [part.id, part]));
  // A file the studio has no media type for (an unusual video format) may ship as any type.
  const fits = (record: AssetRecord | undefined, type: AssetType | undefined) =>
    record === undefined || record.type === type || record.type === 'other';
  return (entry) => {
    const type = facts.byId.get(entry.asset)?.type;
    if (entry.platform === RIGHTS_LOG_PLATFORM || type === 'text' || type === 'other') return null;
    // The last step that is a part: a film is made from its shots, and is delivered as the film.
    const from = madeFrom(entry.asset, facts.byId).findLast((record) => owner.has(record.id));
    if (from !== undefined && fits(from, type)) return owner.get(from.id)!;
    const id = entry.deliverable;
    const outputs = byName.get(id)?.outputs ?? [];
    // A still may ship under the name of its clip, and is not the clip.
    return outputs.length === 0 || outputs.some((output) => fits(output.record, type))
      ? id
      : `${id}-${TYPE_NOUN[type!]?.one ?? type}`;
  };
}

/*
 * The plans of the run as they are now: each storyboard block that fits its schema.
 */
function plansOf(state: RunState): BlockBodyOf<'storyboard'>[] {
  return Object.values(state.docs).flatMap((doc) => {
    if (doc.block !== 'storyboard') return [];
    const parsed = storyboardBody.safeParse(doc.body);
    return parsed.success ? [parsed.data] : [];
  });
}

const SHOWS = new Set<AssetType>(['video', 'image', 'audio', 'model3d']);

/*
 * The picked files with no slot and no version, each a finished file of its own. A file that
 * something else in the run was made from is a step on the way, and none.
 */
function pickedAlone(
  state: RunState,
  facts: RunFacts,
  made: ReadonlyMap<string, readonly PartOutput[]>,
  loose: ReadonlyMap<string, PartOutput>,
): PartOutput[] {
  const picked = [...loose.values()].filter(
    ({ asset, record }) =>
      state.assets[asset] === 'picked' && record !== undefined && SHOWS.has(record.type),
  );
  if (picked.length === 0) return [];
  const results = [...[...made.values()].flat(), ...picked];
  const used = new Set(
    results.flatMap(({ asset }) =>
      madeFrom(asset, facts.byId).flatMap((record) => (record.id === asset ? [] : record.id)),
    ),
  );
  return picked.filter(({ asset }) => !used.has(asset));
}

/*
 * True when the shots of a plan belong to every file it names: one video in several sizes, or a
 * reel and a loop cut from it. Rows that name different files say that they do not. Else the
 * times tell: the longest file then holds most of the shots, while several files with shots of
 * their own (three promos) are each much shorter than all the shots together. Shots with no times
 * and no file belong to all.
 */
function sharesShots({ rows, deliverables = [] }: BlockBodyOf<'storyboard'>): boolean {
  if (deliverables.length === 1) return true;
  if (new Set(rows.map((row) => row.deliverable)).size > 1) return false;
  const shots = rows.reduce((sum, row) => sum + (rowLength(row) ?? 0), 0);
  return Math.max(...deliverables.map((file) => file.length_s)) > 0.75 * shots;
}

/*
 * The finished files and their shots, as the storyboard schema says: the `deliverables` a plan
 * names, with its rows as their shots, else its rows, each a file of its own. A version the plans
 * do not name is one more file. With no plan, the deliverables that have versions are the files
 * and the slots their parts (or the files, when no deliverable has a version). A text deliverable
 * no plan names (subtitles) goes with a file and is none itself.
 */
function specsOf(
  state: RunState,
  plans: readonly BlockBodyOf<'storyboard'>[],
  isText: (id: string) => boolean,
): { files: Spec[]; pieces: Spec[]; oneWork: boolean } {
  const inOrder = (ids: string[]) => orderSlots(ids.map((slot) => ({ slot }))).map((x) => x.slot);
  const versioned = inOrder(deliverablesInPlanOrder(state).map(([id]) => id));
  const works = versioned.filter((id) => !isText(id));
  if (plans.length === 0) {
    const slot = (id: string) => bare(id, true);
    const slots = inOrder(Object.keys(state.slots)).filter((id) => !versioned.includes(id));
    // A job that makes only text has only text files.
    const files = works.length > 0 || slots.length > 0 ? works : versioned;
    return files.length > 0
      ? { files: files.map((id) => bare(id)), pieces: slots.map(slot), oneWork: false }
      : { files: slots.map(slot), pieces: [], oneWork: false };
  }
  const files = new Map<string, Spec>();
  const pieces = new Map<string, Spec>();
  for (const plan of plans) {
    const into = plan.deliverables === undefined ? files : pieces;
    for (const { id, title } of plan.deliverables ?? []) files.set(id, { ...bare(id), title });
    for (const { id, title, in_s = null, out_s = null, deliverable = null } of plan.rows) {
      into.set(id, { ...{ id, title, row: true }, startS: in_s, endS: out_s, file: deliverable });
    }
  }
  for (const id of files.keys()) pieces.delete(id);
  const oneWork = plans.length === 1 && pieces.size > 0 && sharesShots(plans[0]!);
  for (const id of works) if (!files.has(id) && !pieces.has(id)) files.set(id, bare(id));
  return { files: [...files.values()], pieces: [...pieces.values()], oneWork };
}

/*
 * The current file of a part: the newest that is not rejected; among takes only, a picked one
 * comes first, since the pick settled it. Every file rejected: the newest.
 */
function currentOf(outputs: readonly PartOutput[], state: RunState): PartOutput | null {
  const status = (output: PartOutput) => state.assets[output.asset];
  const kept = outputs.filter((output) => status(output) !== 'rejected');
  const takesOnly = outputs.every((output) => output.name.startsWith('take '));
  const picked = takesOnly ? kept.findLast((output) => status(output) === 'picked') : undefined;
  return picked ?? kept.at(-1) ?? outputs.at(-1) ?? null;
}

/*
 * The picture of a video or a 3D model that was made from it (or, for a delivered copy, from the
 * file it was made of): the middle frame of a contact sheet, or a single still. A sheet whose
 * record does not say how many frames it has gives none.
 */
function pictureFrom(
  record: AssetRecord,
  { pictureOf }: RunFacts,
  hasFile: (asset: string) => boolean,
): Pick<PartView, 'sheet' | 'still'> {
  const none = { sheet: null, still: null };
  if (record.type !== 'video' && record.type !== 'model3d') return none;
  const parent = record.made.tool.startsWith('deliver.') ? record.parents[0] : undefined;
  const image = pictureOf.get(record.id) ?? (parent ? pictureOf.get(parent) : undefined);
  if (image === undefined || !hasFile(image.id)) return none;
  if (image.made.tool !== 'frames.contact') return { sheet: null, still: image };
  const { count, shots_shown: shots } = image.made.settings ?? {};
  const frames = Array.isArray(shots) ? shots.length : count;
  if (typeof frames !== 'number' || frames < 1) return none;
  const { columns, rows } = sheetGrid(frames);
  const middle = Math.floor((frames - 1) / 2);
  const place = { column: middle % columns, row: Math.floor(middle / columns) };
  return { sheet: { record: image, columns, rows, ...place }, still: null };
}

/**
 * The newest file of a part that the page can show, starting at its current one.
 */
export function viewOf(
  outputs: readonly PartOutput[],
  current: PartOutput | null,
  facts: RunFacts,
  hasFile: (asset: string) => boolean,
): PartView | null {
  const order = [...(current === null ? [] : [current]), ...outputs.toReversed()];
  for (const output of order) {
    const { record } = output;
    if (record === undefined || !SHOWS.has(record.type) || !hasFile(record.id)) continue;
    const checks = facts.checksOf.get(record.id) ?? [];
    const size = pictureSizeIn(checks);
    return {
      ...{ output, record },
      ...pictureFrom(record, facts, hasFile),
      aspect: size === null ? null : size.width / size.height,
      durationS: durationIn(checks),
    };
  }
  return null;
}

/*
 * The files the agent showed for a part (`mycs show`), oldest first.
 */
function looksOf(state: RunState, id: string, { byId }: RunFacts): PartOutput[] {
  return state.shown.flatMap((shown) => {
    if (shown.part !== id || !('asset' in shown)) return [];
    const { asset, at, index } = shown;
    return [{ asset, name: 'early result', at, index, record: byId.get(asset) }];
  });
}

function scoreText(value: CheckResult['value']): string {
  if (value === undefined) return '';
  // The reviewer scores from 1 to 10 (craft/stages/w5-review.md).
  return typeof value === 'number' && value >= 1 && value <= 10 ? ` ${value}/10` : ` ${value}`;
}

/*
 * The assets the user approved at the final gate, with the index of that answer; none once a later
 * answer at that gate asked for changes.
 */
function approvalOf(state: RunState): { index: number; assets: ReadonlySet<string> } | null {
  const last = state.resolvedGates.findLast((gate) => gate.gate === 'final');
  if (last?.by !== 'user' || last.binding === undefined) return null;
  const { versions, takes, picked } = last.binding;
  return { index: last.index, assets: new Set([...versions, ...takes, ...picked]) };
}

/*
 * How a part does. Its current file is judged first, by its own checks, the answer of the user
 * and its own reviews, in that order; the other files of the part say nothing about it. An open
 * note the user pinned on an earlier file while this one was there counts as a note on this one.
 * Only a file with no word of its own looks further back: a change asked for on an earlier file
 * waits for its review in this one, or still waits for its fix when a review asked for it while
 * this file was there.
 */
function judge(
  outputs: readonly PartOutput[],
  current: PartOutput | null,
  state: RunState,
  { checksOf, verdictsOf }: RunFacts,
  approval: ReturnType<typeof approvalOf>,
  guest: boolean,
): Pick<NowPart, 'state' | 'stateText' | 'reason'> {
  if (current === null) {
    return { state: 'todo', stateText: state.ended ? 'Not made' : 'Not started', reason: null };
  }
  if (state.assets[current.asset] === 'rejected') {
    const stateText = state.ended ? 'Dropped' : 'Rejected';
    return { state: 'rejected', stateText, reason: null };
  }
  const fix = (reason: string | null) =>
    ({ state: 'fix', stateText: 'Needs a fix', reason }) as const;
  const failed = checksOf.get(current.asset)?.findLast((check) => check.verdict === 'fail');
  if (failed !== undefined) return fix(reasonOf(failed));
  const approved = approval !== null && approval.assets.has(current.asset);
  const own = verdictsOf.get(current.asset) ?? [];
  const earlier = outputs
    .filter((output) => output.index < current.index)
    .flatMap((output) => verdictsOf.get(output.asset) ?? [])
    .sort((a, b) => a.index - b.index);
  const late = earlier.filter((entry) => entry.index > current.index);
  // An approval settles the notes that came before it.
  const notes = [...own, ...late].filter(
    (entry) => entry.open && !(approved && entry.index < approval.index),
  );
  if (notes.length > 0) {
    const texts = notes.map((entry) => entry.reason).join(' / ');
    return fix(`${guest ? 'The user' : 'You'} noted: ${texts}`);
  }
  if (approved) {
    return { state: 'passed', stateText: guest ? 'Approved' : 'Approved by you', reason: null };
  }
  const review = own.findLast((entry) => !entry.fail);
  if (review !== undefined) {
    return { state: 'passed', stateText: `Passed${scoreText(review.value)}`, reason: null };
  }
  const last = earlier.at(-1);
  const asked = (entry: Verdict) => entry.asset === last?.asset && entry.fail;
  const failedLate = late.findLast((entry) => asked(entry) && !entry.note);
  if (failedLate !== undefined) return fix(failedLate.reason);
  if (earlier.some(asked)) {
    return { state: 'fixed', stateText: 'Fixed, waiting for review', reason: null };
  }
  return { state: 'drafted', stateText: 'Drafted', reason: null };
}

/**
 * The parts of a run as the log holds them, before the page turns them into the parts of a
 * finished job (`finishedParts`).
 */
export function partsOf(input: NowInput): Parts {
  const { state, events, assets, hasFile = () => true, guest = false } = input;
  const facts = factsOf(state, events, assets);
  const { made, loose } = outputsById(events, facts);
  const approval = approvalOf(state);
  // With no plan, a slot can hold anything: the soundtrack of a film is no shot.
  const isSound = (outputs: readonly PartOutput[]) => outputs.at(-1)?.record?.type === 'audio';
  const build = (specs: readonly Spec[], loose = false): NowPart[] => {
    const numbers = seriesOf(specs.map((spec) => spec.id))?.numbers;
    return specs.map((spec, index) => {
      const outputs = made.get(spec.id) ?? [];
      const current = currentOf(outputs, state);
      const own = outputs.length > 0;
      // What the agent showed for a part is its picture until the part has a file of its own.
      const view = viewOf(own ? outputs : looksOf(state, spec.id, facts), current, facts, hasFile);
      const work = partWork(state, spec.id);
      const judged = judge(outputs, current, state, facts, approval, guest);
      if (!own && !state.ended && (work ?? view) !== null) judged.stateText = NO_FILE;
      return {
        id: spec.id,
        title: spec.title ?? words(spec.id),
        loose,
        file: spec.file,
        noun: spec.row && (plans.length > 0 || !isSound(outputs)) ? state.partName : null,
        number: numbers?.[index] ?? null,
        startS: spec.startS,
        endS: spec.endS,
        outputs,
        current,
        view,
        viewNote:
          view !== null && current !== null && view.output !== current
            ? `This shows ${view.output.name}. The newest file, ${current.name}, is ${isMotionPreview(current.record) ? 'a live preview with no picture' : 'not one this page can show'}.`
            : view !== null && !own
              ? 'This is an early result, not a file of its own yet.'
              : null,
        work,
        ...judged,
      };
    });
  };
  const isText = (id: string) => made.get(id)?.at(-1)?.record?.type === 'text';
  const plans = plansOf(state);
  const specs = specsOf(state, plans, isText);
  const alone = pickedAlone(state, facts, made, loose);
  for (const output of alone) made.set(output.asset, [output]);
  const picks = alone.map(({ asset, record }, index): Spec => {
    const name = words(TYPE_NOUN[record!.type]?.one ?? 'file');
    return { ...bare(asset), title: alone.length === 1 ? name : `${name} ${index + 1}` };
  });
  const files = [...build(specs.files), ...build(picks, true)];
  const pieces = build(specs.pieces);
  // The rows of a plan are the shots of its file; a sound has parts and no shots.
  const sound = typeNoun([...files, ...pieces]) === TYPE_NOUN.audio;
  const piece = plans.length === 0 || sound ? 'part' : 'shot';
  return {
    files,
    pieces,
    oneWork: files.length === 1 || specs.oneWork,
    facts,
    fileNoun: fileNounOf(mainFiles(files)),
    pieceNoun: nounOf(pieces, { one: piece, many: `${piece}s` }),
  };
}

/**
 * The parts of an ended run: a delivered file shows its delivered copy, any other part with a
 * file is ready, and nothing asks for more work. A delivered file the plan does not name joins
 * them. A run that has not ended keeps its parts as they are.
 */
export function finishedParts(parts: Parts, input: NowInput): Parts {
  const { state, hasFile = () => true } = input;
  const { facts } = parts;
  if (!state.ended) return parts;
  const partOf = deliveredTo(facts, parts);
  const shipped = new Map<string, PartOutput[]>();
  const outdated = new Map(
    outdatedDeliveries(state, (asset) => facts.byId.get(asset)?.parents ?? []).map((entry) => [
      entry.asset,
      entry,
    ]),
  );
  for (const entry of currentDeliveries(state)) {
    const record = facts.byId.get(entry.asset);
    const id = partOf(entry);
    if (id === null) continue;
    const name = deliveredWords(entry);
    const copy = { asset: entry.asset, name, at: entry.at, index: state.lastIndex, record };
    shipped.set(id, [...(shipped.get(id) ?? []), copy]);
  }
  const deliver = (part: NowPart, copies: PartOutput[]): NowPart => {
    const current = copies.at(-1)!;
    return {
      ...part,
      state: 'delivered',
      stateText: 'Delivered',
      reason: null,
      outputs: [...part.outputs, ...copies],
      current,
      view: viewOf(copies, current, facts, hasFile) ?? part.view,
      viewNote: null,
    };
  };
  const finish = (part: NowPart): NowPart => {
    const copies = shipped.get(part.id);
    const left = copies?.map(({ asset }) => outdated.get(asset));
    const [old] = left ?? [];
    if (old !== undefined && left!.every((entry) => entry !== undefined)) {
      const reason = `The delivered file is still v${old.version}`;
      return { ...part, state: 'ready', stateText: `v${old.newest} is not delivered yet`, reason };
    }
    if (copies !== undefined) return deliver(part, copies);
    return part.current === null || part.state === 'rejected'
      ? part
      : { ...part, state: 'ready', stateText: 'Ready', reason: null };
  };
  const known = new Set([...parts.files, ...parts.pieces].map((part) => part.id));
  const extra = [...shipped]
    .filter(([id]) => !known.has(id))
    .map(([id, copies]) => {
      const none = {
        loose: false,
        noun: null,
        number: null,
        outputs: [],
        current: null,
        view: null,
        viewNote: null,
        work: null,
      };
      const todo = { state: 'todo', stateText: 'Not made', reason: null } as const;
      return deliver({ ...bare(id), title: words(id), ...none, ...todo }, copies);
    });
  return {
    ...parts,
    files: [...parts.files.map(finish), ...extra],
    pieces: parts.pieces.map(finish),
  };
}

/**
 * The part whose file came last among those with something to show: the large preview opens on it.
 */
export function newestPart(parts: readonly NowPart[]): NowPart | null {
  return parts.reduce<NowPart | null>((best, part) => {
    if (part.view === null) return best;
    return best === null || part.view.output.index > best.view!.output.index ? part : best;
  }, null);
}

/*
 * A part with no file that is worked on or has an early result: `Not started` would not be true.
 */
const NO_FILE = 'No file yet';

const STATE_LABELS: readonly [PartState, string][] = [
  ['fix', 'Needs a fix'],
  ['fixed', 'Fixed, waiting for review'],
  ['passed', 'Passed'],
  ['drafted', 'Drafted'],
  ['delivered', 'Delivered'],
  ['ready', 'Ready'],
  ['rejected', 'Rejected'],
  ['todo', 'Not started'],
  ['inside', 'No separate file'],
];

/*
 * The states that read otherwise once nothing more is made.
 */
const ENDED_LABELS: Partial<Record<PartState, string>> = { rejected: 'Dropped', todo: 'Not made' };

/**
 * One filter of a list of parts.
 */
export interface StateFilter {
  /**
   * The state it shows.
   */
  state: PartState;
  /**
   * Its name.
   */
  label: string;
  /**
   * How many parts are in it.
   */
  count: number;
}

/**
 * The states a list of parts can be filtered by, in the order the page offers them. States that
 * no part is in are left out.
 */
export function stateFilters(parts: readonly NowPart[], ended: boolean): StateFilter[] {
  const begun = parts.some((part) => part.stateText === NO_FILE);
  return STATE_LABELS.map(([state, label]) => ({
    state,
    label:
      (ended ? ENDED_LABELS[state] : undefined) ?? (begun && state === 'todo' ? NO_FILE : label),
    count: countState(parts, state),
  })).filter((filter) => filter.count > 0);
}
