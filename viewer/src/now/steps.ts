import {
  type AssetRecord,
  type AssetType,
  type DocState,
  INFORMING_TOOLS,
  type RunState,
  currentDeliveries,
  sourceIds,
} from '../../../src/core/pure.js';
import {
  type NowInput,
  type NowPart,
  type Parts,
  TYPE_NOUN,
  countState,
  countText,
  fullName,
  madeParts,
  mainFiles,
} from './parts.js';

/**
 * The steps of a job on the Now view, each with the count the log holds and what came out of it.
 * The steps follow from what the run made, not from its stages: a job with no source files has
 * no such step.
 *
 * @module
 */

/**
 * A step of the job.
 */
export type StepId = 'sources' | 'plan' | 'pieces' | 'files' | 'review' | 'deliver';

/**
 * One step, with its progress and what came out of it.
 */
export interface Step {
  /**
   * The step.
   */
  id: StepId;
  /**
   * Its name.
   */
  name: string;
  /**
   * `done`, `now` for a step that is under way, or `todo`.
   */
  status: 'done' | 'now' | 'todo';
  /**
   * Its progress in plain words, with real counts.
   */
  text: string;
  /**
   * The documents that came out of it.
   */
  docs: DocState[];
  /**
   * The files that came out of it, newest first.
   */
  assets: AssetRecord[];
  /**
   * The parts whose review asks for a fix.
   */
  fixes: NowPart[];
  /**
   * The texts the agent showed as early results of it, newest first.
   */
  texts: string[];
}

/*
 * The steps that bring in a file from an archive or an earlier job: it is input, as a file someone
 * added is.
 */
const FETCH_TOOLS = new Set(['source.get', 'library.reuse']);

/*
 * The files of the run that are no part of the result, split by where they belong: the sources
 * with what was read from them (transcripts, probe reports, contact sheets of a source), and the
 * working files of the parts (cuts, generated sounds, contact sheets of a version). Newest first.
 */
function otherFiles(
  state: RunState,
  events: NowInput['events'],
  parts: Parts,
): { sources: AssetRecord[]; read: AssetRecord[]; work: AssetRecord[] } {
  const { byId } = parts.facts;
  const given = sourceIds(events, [...byId.values()]);
  const results = new Set([
    ...[...parts.files, ...parts.pieces].flatMap((part) => part.outputs.map((o) => o.asset)),
    ...state.deliveries.map((entry) => entry.asset),
  ]);
  const early = new Set<string>();
  const found = {
    sources: [] as AssetRecord[],
    read: [] as AssetRecord[],
    work: [] as AssetRecord[],
  };
  const seen = new Set<string>();
  for (const event of events) {
    if (event.type !== 'asset.add') continue;
    const record = byId.get((event.data as { asset: string }).asset);
    if (record === undefined || seen.has(record.id) || results.has(record.id)) continue;
    seen.add(record.id);
    const informs = INFORMING_TOOLS.has(record.made.tool);
    if (given.has(record.id) || FETCH_TOOLS.has(record.made.tool)) found.sources.push(record);
    else if (informs && record.parents.every((id) => early.has(id))) found.read.push(record);
    else {
      found.work.push(record);
      continue;
    }
    early.add(record.id);
  }
  // Newest first.
  return {
    sources: found.sources.reverse(),
    read: found.read.reverse(),
    work: found.work.reverse(),
  };
}

/*
 * Files counted by media type: `2 videos, 18 pictures, 1 other file`.
 */
function typeCounts(records: readonly AssetRecord[]): string {
  const counts = new Map<AssetType | 'rest', number>();
  for (const { type } of records) {
    const key = TYPE_NOUN[type] === undefined ? 'rest' : type;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const other = counts.size === 1 ? 'file' : 'other file';
  return [...counts]
    .sort(([a], [b]) => Number(a === 'rest') - Number(b === 'rest'))
    .map(([type, count]) =>
      countText(
        count,
        (type === 'rest' ? undefined : TYPE_NOUN[type]) ?? { one: other, many: `${other}s` },
      ),
    )
    .join(', ');
}

/*
 * The review in counts. A finished job says only what passed: a failed review there was settled
 * by the user or by a later file, and asks for nothing.
 */
function reviewText(parts: readonly NowPart[], ended: boolean): string {
  const passed = countState(parts, 'passed');
  const fix = countState(parts, 'fix');
  const fixed = countState(parts, 'fixed');
  const checked = passed + fix + fixed;
  if (checked === 0) return 'nothing checked yet';
  if (ended) return `${checked} checked, ${passed} passed`;
  const rest = [
    `${passed} passed`,
    ...(fix > 0 ? [`${fix} ${fix === 1 ? 'needs' : 'need'} a fix`] : []),
    ...(fixed > 0 ? [`${fixed} fixed, waiting for review`] : []),
  ];
  return `${checked} checked: ${rest.join(', ')}`;
}

/**
 * Builds the steps of a job from its parts as the log holds them. An ended run shows only the
 * steps that happened.
 */
export function buildSteps(input: NowInput, parts: Parts): Step[] {
  const { state, events } = input;
  const { pieces, fileNoun, pieceNoun } = parts;
  const files = mainFiles(parts.files);
  const { byId } = parts.facts;
  const other = otherFiles(state, events, parts);
  const docs = Object.values(state.docs);
  const planned = docs.some((doc) => doc.block === 'storyboard');
  const ownPieces = madeParts(pieces);
  const steps: Step[] = [];
  const add = (step: Pick<Step, 'id' | 'name' | 'status' | 'text'> & Partial<Step>) =>
    steps.push({ docs: [], assets: [], fixes: [], texts: [], ...step });

  if (other.sources.length > 0) {
    const text = typeCounts(other.sources);
    const files = [...other.read, ...other.sources];
    add({ id: 'sources', name: 'Source files', status: 'done', text, assets: files });
  }
  if (docs.length > 0) {
    const what =
      pieces.length > 0 ? countText(pieces.length, pieceNoun) : countText(files.length, fileNoun);
    add({
      id: 'plan',
      name: 'Plan',
      status: planned || madeParts(files).length > 0 ? 'done' : 'now',
      text: planned
        ? `${what} planned`
        : countText(docs.length, { one: 'document', many: 'documents' }),
      docs,
    });
  }
  const making = (id: 'pieces' | 'files', list: readonly NowPart[], name: string) => {
    const made = madeParts(list).length;
    const out = countState(list, 'rejected');
    add({
      id,
      name,
      status: made + out === 0 ? 'todo' : made < list.length && !state.ended ? 'now' : 'done',
      text:
        made + out === 0
          ? `${list.length === 1 ? 'not' : 'none'} drafted yet`
          : `${made} of ${list.length} drafted${out > 0 ? `, ${out} rejected` : ''}`,
      assets: id === 'files' || files.length === 0 ? other.work : [],
    });
  };
  if (ownPieces.length > 0) making('pieces', pieces, `Make the ${pieceNoun.many}`);
  const [file] = files;
  if (file !== undefined) {
    const verb = pieces.length > 0 ? 'Put together' : 'Make';
    const name = files.length === 1 ? `: ${fullName(file)}` : ` the ${fileNoun.many}`;
    making('files', files, `${verb}${name}`);
  }

  // The shots count in the review only while they have files of their own, and a picked file that
  // belongs to no part only once it was judged: its fix must not hide behind a done review.
  const extra = parts.files.filter(
    (part) => !files.includes(part) && countState([part], 'passed', 'fix', 'fixed') > 0,
  );
  const judged = [...files, ...ownPieces, ...extra];
  const checked = countState(judged, 'passed', 'fix', 'fixed');
  if (judged.length > 0) {
    const done = countState(judged, 'passed') === judged.length || state.ended;
    add({
      id: 'review',
      name: 'Review',
      status: checked === 0 ? 'todo' : done ? 'done' : 'now',
      text: reviewText(judged, state.ended),
      fixes: state.ended ? [] : judged.filter((part) => part.state === 'fix'),
    });
    const shipped = [...new Set(currentDeliveries(state).map((entry) => entry.asset))];
    add({
      id: 'deliver',
      name: 'Deliver',
      status: shipped.length === 0 ? 'todo' : 'done',
      text:
        shipped.length === 0
          ? 'nothing delivered yet'
          : `${countText(shipped.length, { one: 'file', many: 'files' })} delivered`,
      assets: shipped.flatMap((id) => byId.get(id) ?? []).toReversed(),
    });
  }
  addShown(state, parts, steps);
  return state.ended ? steps.filter((step) => step.status !== 'todo') : steps;
}

/*
 * Puts each early result under the step that makes its part; one with no part of the plan goes
 * under the first step that is not done, where the job is.
 */
function addShown(state: RunState, { files, pieces, facts }: Parts, steps: readonly Step[]): void {
  const byId = (id: StepId) => steps.find((step) => step.id === id);
  const current = steps.find((step) => step.status !== 'done') ?? steps.at(-1);
  for (const shown of state.shown) {
    const isIt = (part: NowPart) => part.id === shown.part;
    const making =
      (pieces.some(isIt) ? byId('pieces') : undefined) ??
      ([...files, ...pieces].some(isIt) ? byId('files') : undefined);
    const step = making ?? current;
    if (step === undefined) continue;
    if ('text' in shown) step.texts.unshift(shown.text);
    else {
      const record = facts.byId.get(shown.asset);
      if (record === undefined) continue;
      step.assets = [record, ...step.assets.filter((asset) => asset !== record)];
    }
  }
}
