import {
  AUTO,
  type AssetRecord,
  type CheckResult,
  type FeedItem,
  NOTES,
  REJECT,
  type ResolvedGate,
  brokenText,
  workText,
} from '../../../src/core/pure.js';
import {
  type NowInput,
  type NowPart,
  type Parts,
  countText,
  deliveredTo,
  fileNounOf,
} from './parts.js';
import { isReview } from './facts.js';
import { partName } from './work.js';

/**
 * What happened in a job, in short plain lines: what the agent said, what the user answered,
 * warnings and pauses as they came, early results, work that broke, and the new files and reviews
 * in groups.
 *
 * @module
 */

/**
 * One line of the news.
 */
export interface NewsLine {
  /**
   * When it happened; for a group, when its last event came.
   */
  at: string;
  /**
   * What it is, for its look: a warning, an answer or a word of someone, or a group of results.
   */
  kind: 'warn' | 'said' | 'result';
  /**
   * The line.
   */
  text: string;
  /**
   * The file it is about, for an early result.
   */
  record?: AssetRecord;
}

/*
 * Orders two ISO times; a plain comparison, since a long run sorts many thousands.
 */
const inTime = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/*
 * A quiet time longer than this ends a group of results.
 */
const GAP_MS = 10 * 60_000;

/*
 * One result before it is grouped.
 */
interface Result {
  at: string;
  kind: 'drafted' | 'again' | 'reviewed' | 'delivered';
  /*
   * True for a finished file, false for a shot of one.
   */
  file: boolean;
  id: string;
  verdict: CheckResult['verdict'] | null;
}

interface Group {
  first: Result;
  at: string;
  /*
   * The parts of the group; for reviews, each with its last verdict.
   */
  parts: Map<string, CheckResult['verdict'] | null>;
}

const SPOKEN: Partial<
  Record<FeedItem['kind'], (item: FeedItem, who: string) => string | undefined>
> = {
  say: (item) => item.named ?? item.text,
  warn: (item) => item.named ?? item.text,
  'run.pause': (item, who) => `${who} paused the job${item.text.replace(/^Paused/, '')}`,
  'run.resume': (_item, who) => `${who} resumed the job`,
  'run.stop': (item, who) => `${who} stopped the job${item.text.replace(/^Stopped/, '')}`,
  'run.end': () => 'The job is finished',
  'run.reopen': (_item, who) => `${who} opened the job again with a note`,
  // Only a step that nothing came out of has a line of its own: the reason.
  'stage.enter': (item) => item.why,
};

/*
 * An answer of the user in words. The question is the gate's title.
 */
function answerText({ gate, title, answer }: ResolvedGate, who: string): string {
  const question = title ?? gate;
  if (answer === NOTES) return `${who} asked for changes: ${question}`;
  if (answer === REJECT) return `${who} said no: ${question}`;
  return /^(approve|yes|ok)$/i.test(answer)
    ? `${who} approved: ${question}`
    : `${who} answered “${question}”: ${answer}`;
}

function groupText(group: Group, parts: Parts): string {
  const { first } = group;
  const ids = [...group.parts.keys()];
  const list = first.file ? parts.files : parts.pieces;
  // A delivered file that is no copy of a part (a still of a clip) has no part to be named by.
  const known = ids.every((id) => list.some((part) => part.id === id));
  // The noun of the job's files does not fit a group with a picked file that is none of them.
  const grouped = list.filter((part) => group.parts.has(part.id));
  const fileNoun = grouped.some((part) => part.loose) ? fileNounOf(grouped) : parts.fileNoun;
  const own = first.file ? fileNoun : parts.pieceNoun;
  const noun = known ? own : { one: 'file', many: 'files' };
  const only: NowPart | undefined =
    ids.length === 1 ? list.find((part) => part.id === ids[0]) : undefined;
  const name =
    only === undefined
      ? null
      : only.number === null
        ? `“${only.title}”`
        : `${noun.one} ${only.number}`;
  const many = countText(ids.length, noun);
  if (first.kind === 'drafted') return `Drafted ${name ?? many}`;
  if (first.kind === 'delivered') return `Delivered ${name ?? many}`;
  if (first.kind === 'again') {
    return name === null ? `New versions of ${many}` : `New version of ${name}`;
  }
  const failed = [...group.parts.values()].filter((verdict) => verdict === 'fail').length;
  const passed = ids.length - failed;
  if (name !== null) return `Reviewed ${name}: ${failed > 0 ? 'needs a fix' : 'passed'}`;
  const counts = [
    ...(passed > 0 ? [`${passed} passed`] : []),
    ...(failed > 0 ? [`${failed} ${failed === 1 ? 'needs' : 'need'} a fix`] : []),
  ];
  return `Reviewed ${many}: ${counts.join(', ')}`;
}

/*
 * The results of the parts: their first file, later files, review verdicts and deliveries. The
 * checks that measure a file are not listed: a part that fails one says so itself.
 */
function resultsOf(input: NowInput, parts: Parts): Result[] {
  const partOf = new Map<string, { file: boolean; id: string }>();
  const results: Result[] = [];
  const read = (list: readonly NowPart[], file: boolean) => {
    for (const { id, outputs } of list) {
      outputs.forEach((output, index) => {
        partOf.set(output.asset, { file, id });
        const kind = index === 0 ? 'drafted' : 'again';
        results.push({ at: output.at, kind, file, id, verdict: null });
      });
    }
  };
  read(parts.pieces, false);
  read(parts.files, true);
  for (const event of input.events) {
    if (event.type === 'check') {
      const check = event.data as CheckResult;
      const part = check.asset === undefined ? undefined : partOf.get(check.asset);
      if (part === undefined || !isReview(check)) continue;
      results.push({ at: event.at, kind: 'reviewed', ...part, verdict: check.verdict });
    }
  }
  const deliveryOf = deliveredTo(parts.facts, parts);
  for (const entry of input.state.deliveries) {
    const id = deliveryOf(entry);
    if (id === null) continue;
    results.push({ at: entry.at, kind: 'delivered', file: true, id, verdict: null });
  }
  return results;
}

/*
 * The early results the agent showed, and the work that broke. Work that starts and ends well is
 * no news: its file is.
 */
function workNews({ state }: NowInput, parts: Parts): NewsLine[] {
  return [
    ...state.shown.map((shown): NewsLine => {
      const name = partName(parts, shown.part);
      const text = [
        `Early result${name === undefined ? '' : ` for ${name}`}`,
        ...(shown.title === undefined ? [] : [shown.title]),
        ...('text' in shown ? [shown.text] : []),
      ].join(': ');
      const record = 'asset' in shown ? parts.facts.byId.get(shown.asset) : undefined;
      return { at: shown.at, kind: 'result', text, ...(record === undefined ? {} : { record }) };
    }),
    ...state.brokenWork.map((work): NewsLine => {
      const text = `${workText(work, partName(parts, work.part))} ${brokenText(work)}`;
      return { at: work.endedAt, kind: 'warn', text };
    }),
  ];
}

/**
 * The news of a run, newest first. Results of one kind that follow each other make one line; a
 * line someone said, or ten quiet minutes, starts a new one.
 */
export function newsLines(input: NowInput, parts: Parts): NewsLine[] {
  const { state, guest = false } = input;
  const user = guest ? 'The user' : 'You';
  const spoken: NewsLine[] = [
    ...state.feed.flatMap((item): NewsLine[] => {
      const who = item.by === 'user' ? user : `The ${item.by}`;
      const text = SPOKEN[item.kind]?.(item, who);
      if (text === undefined) return [];
      return [{ at: item.at, kind: item.kind === 'warn' ? 'warn' : 'said', text }];
    }),
    ...state.resolvedGates
      .filter((gate) => gate.by === 'user' && gate.answer !== AUTO)
      .map((gate): NewsLine => ({ at: gate.at, kind: 'said', text: answerText(gate, user) })),
  ];
  const lines = [...spoken, ...workNews(input, parts)];
  const open = new Map<string, Group>();
  const close = (key: string, group: Group) => {
    lines.push({ at: group.at, kind: 'result', text: groupText(group, parts) });
    open.delete(key);
  };
  const breaks = spoken.map((line) => line.at).sort();
  // How many breaks came up to the result at hand; both lists run in time.
  let passed = 0;
  const results = resultsOf(input, parts).sort((a, b) => inTime(a.at, b.at));
  for (const result of results) {
    const key = `${result.kind} ${result.file}`;
    const group = open.get(key);
    while (passed < breaks.length && breaks[passed]! <= result.at) passed += 1;
    const spokenAt = breaks[passed - 1];
    if (group !== undefined) {
      const quiet = Date.parse(result.at) - Date.parse(group.at) > GAP_MS;
      const cut = spokenAt !== undefined && spokenAt > group.at;
      if (quiet || cut) close(key, group);
    }
    const into = open.get(key) ?? { first: result, at: result.at, parts: new Map() };
    into.at = result.at;
    into.parts.set(result.id, result.verdict);
    open.set(key, into);
  }
  for (const [key, group] of open) close(key, group);
  return lines
    .map((line, index) => ({ line, index }))
    .sort((a, b) => inTime(b.line.at, a.line.at) || b.index - a.index)
    .map(({ line }) => line);
}
