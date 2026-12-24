import { type RunState, brokenText, workText } from '../../../src/core/pure.js';
import { dayClockText } from '../model/run-view.js';
import type { Parts } from './parts.js';

/**
 * What is being worked on in a run right now and what broke, in plain words, and how long the
 * run is quiet. Read from the work records of the log; a run from before them has none.
 *
 * @module
 */

/**
 * One piece of work on the page.
 */
export interface WorkLine {
  /**
   * The work id.
   */
  id: string;
  /**
   * What it is, the part it is for, and for work that broke, how.
   */
  text: string;
  /**
   * When it started, or null for work that broke.
   */
  since: string | null;
  /**
   * True when a tool does it, false for work by hand.
   */
  tool: boolean;
}

/**
 * What the work records say of one part, next to its state.
 */
export interface PartWork {
  /**
   * The words.
   */
  text: string;
  /**
   * True while it is worked on, false when the work on it broke.
   */
  live: boolean;
}

/*
 * The work that broke and still says something about the job: nothing newer came for its part,
 * and the job goes on.
 */
const brokenNow = (state: RunState) =>
  state.ended || state.stopped ? [] : state.brokenWork.filter((work) => !work.settled);

/**
 * What the work records say of one part, or null when nobody works on it and nothing broke.
 */
export function partWork(state: RunState, id: string): PartWork | null {
  if (Object.values(state.work).some((work) => work.part === id)) {
    return { text: 'Working now', live: true };
  }
  const broken = brokenNow(state).findLast((work) => work.part === id);
  if (broken === undefined) return null;
  return { text: broken.outcome === 'lost' ? 'Work stopped' : 'Work failed', live: false };
}

/**
 * What a part is called in a sentence: `clip 03` in a numbered series, else its title. A part that
 * no plan names keeps its id.
 */
export function partName(parts: Parts, id: string | undefined): string | undefined {
  const { files, pieces, fileNoun, pieceNoun } = parts;
  const file = files.find((part) => part.id === id);
  const part = file ?? pieces.find((entry) => entry.id === id);
  if (part === undefined) return id;
  const noun = file === undefined ? pieceNoun : fileNoun;
  return part.number === null ? part.title : `${noun.one} ${part.number}`;
}

/**
 * The work of a run that shows now: what is under way, oldest first, then what broke.
 */
export function workLines(state: RunState, parts: Parts): WorkLine[] {
  return [
    ...Object.values(state.work).map((work) => ({
      id: work.work,
      text: workText(work, partName(parts, work.part)),
      since: work.at,
      tool: work.tool !== undefined,
    })),
    ...brokenNow(state).map((work) => ({
      id: work.work,
      text: `${workText(work, partName(parts, work.part))} ${brokenText(work)}`,
      since: null,
      tool: work.tool !== undefined,
    })),
  ];
}

const minutesText = (minutes: number) =>
  minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;

/**
 * A time that passed, for a clock that moves: `14 s`, `2 min 14 s`, `1 h 5 min`.
 */
export function spanText(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes} min ${seconds % 60} s` : minutesText(minutes);
}

/**
 * Says for how long nothing new came, once that is `limit` minutes or more, and which tool still
 * runs; else null. A limit of 0 never says it.
 */
export function quietText(
  since: string,
  work: readonly WorkLine[],
  now: number,
  limit: number,
): string | null {
  const minutes = Math.floor((now - Date.parse(since)) / 60_000);
  if (limit === 0 || minutes < limit) return null;
  const quiet = `Nothing new for ${minutesText(minutes)}.`;
  const [first, ...more] = work.filter((line) => line.tool && line.since !== null);
  if (first === undefined) return quiet;
  const at = dayClockText(first.since!, now);
  return more.length === 0
    ? `${quiet} “${first.text}” still runs, since ${at}.`
    : `${quiet} ${more.length + 1} tools still run, the first since ${at}.`;
}
