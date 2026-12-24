import { type RunState, finalPassChanges } from '../../../src/core/pure.js';
import { type NewsLine, newsLines } from './news.js';
import {
  type Noun,
  type NowInput,
  type NowPart,
  type Parts,
  countState,
  countText,
  fileNounOf,
  finishedParts,
  hasFinishedFile,
  madeParts,
  mainFiles,
  partsOf,
} from './parts.js';
import { type Step, buildSteps } from './steps.js';
import { type ResultFile, resultsOf } from '../results/model.js';
import { type WorkLine, workLines } from './work.js';

/**
 * The model of the Now view: where a job is, how each part of it does and what came out, read
 * from the run state, the run events and the asset records only. It holds for every kind of job
 * (clips, one video, pictures, sound, 3D) and never reads the workflow name: the layout follows
 * from what the plan and the log hold.
 *
 * @module
 */

/**
 * Where the job is as a whole.
 */
export type Phase = 'working' | 'waiting' | 'paused' | 'stopped' | 'finished';

/**
 * Everything the Now view shows.
 */
export interface NowModel extends Parts {
  /**
   * Where the job is.
   */
  phase: Phase;
  /**
   * What happens now, in one line.
   */
  headline: string;
  /**
   * What waits on the user, in one line.
   */
  sub: string;
  /**
   * `one` for a job that makes one work (a large preview, then its parts), else `many` (a grid of
   * tiles).
   */
  layout: 'one' | 'many';
  /**
   * True when the shots of one work have real times that follow each other, so a time strip is
   * true.
   */
  strip: boolean;
  /**
   * The shots of each finished file, when the plan gives several files shots of their own, then
   * the shots of no one file; else empty.
   */
  groups: PieceGroup[];
  /**
   * The step the job is at in the words of its workflow, and what the user sees from it. Null when
   * the log does not say and once nothing more is made.
   */
  now: RunState['step'];
  /**
   * The steps of the job, with real counts.
   */
  steps: Step[];
  /**
   * What happened, newest first.
   */
  news: NewsLine[];
  /**
   * When the last new file came, or null.
   */
  lastOutputAt: string | null;
  /**
   * What is being worked on now, then what broke.
   */
  work: WorkLine[];
  /**
   * The finished files, as Results shows them.
   */
  results: ResultFile[];
  /**
   * The note of the user that opened the ended job again, until it ends again; else null.
   */
  reopened: Reopened | null;
  /**
   * When the last line of the log came, or null when the job does not go on by itself (it ended,
   * stopped, is paused or waits for the user).
   */
  quietSince: string | null;
}

/**
 * The note that opened an ended job again.
 */
export interface Reopened {
  /**
   * The words of the note.
   */
  text: string;
  /**
   * The part it is for, or null for a note on another file.
   */
  part: NowPart | null;
  /**
   * What the agent answered last, or null.
   */
  answer: string | null;
}

function reopenedFor(state: RunState, { files, pieces }: Parts): Reopened | null {
  const note = state.reopened === null ? undefined : state.notes[state.reopened.note];
  if (note === undefined) return null;
  return {
    text: note.text,
    part:
      [...files, ...pieces].find((part) =>
        part.outputs.some((output) => output.asset === note.asset),
      ) ?? null,
    answer: note.answers.at(-1)?.text ?? null,
  };
}

/**
 * The shots of one finished file.
 */
export interface PieceGroup {
  /**
   * The file, or undefined for the shots that belong to no one file.
   */
  file: NowPart | undefined;
  /**
   * Its shots.
   */
  pieces: NowPart[];
  /**
   * True when they have real times that follow each other, so a time strip is true.
   */
  strip: boolean;
}

function groupsOf({ files, pieces }: Parts): PieceGroup[] {
  const own = files.filter((file) => pieces.some((part) => part.file === file.id));
  if (own.length < 2) return [];
  return [...own, undefined].flatMap((file) => {
    const list = pieces.filter((part) => part.file === (file?.id ?? null));
    const strip = file !== undefined && hasRealTimes(list);
    return list.length === 0 ? [] : [{ file, pieces: list, strip }];
  });
}

/*
 * True when the shots follow each other in time with no overlap, so a strip of their lengths
 * tells the truth. Shots with no times get none. Legacy only: in a plan from before the times
 * were optional, pictures share the times 0 to 1, and get none either.
 */
function hasRealTimes(parts: readonly NowPart[]): boolean {
  return (
    parts.length > 1 &&
    parts.every((part, index) => {
      if (part.startS === null || part.endS === null) return false;
      const before = parts[index - 1]?.endS ?? null;
      // Times are written to a few decimals, so an end and the next start may differ by a hair.
      return before === null || part.startS >= before - 0.001;
    })
  );
}

/*
 * The progress of the parts, from counts only.
 */
function progressText(state: RunState, parts: readonly NowPart[], noun: Noun): string {
  const all = parts.length;
  const made = madeParts(parts).length;
  const passed = countState(parts, 'passed');
  const checked = countState(parts, 'passed', 'fix', 'fixed');
  if (all === 0) {
    const planning = Object.keys(state.docs).length > 0;
    return planning
      ? 'Planning. Nothing is made yet.'
      : 'The job has started. Nothing is made yet.';
  }
  const rejected = countState(parts, 'rejected');
  if (made === 0 && rejected === 0) {
    return `${countText(all, noun)} planned, ${all === 1 ? 'not' : 'none'} drafted yet`;
  }
  if (all === 1) {
    const texts: Partial<Record<NowPart['state'], string>> = {
      fix: 'needs a fix',
      fixed: 'is fixed and waits for a review',
      passed: 'passed',
      rejected: 'was rejected',
    };
    return `The ${noun.one} ${texts[parts[0]!.state] ?? 'is drafted'}`;
  }
  const every = all === 2 ? 'Both' : `All ${all}`;
  if (passed === all) return `${every} ${noun.many} passed`;
  const verb = made < all ? 'Making' : 'Reviewing';
  if (checked > 0) return `${verb} the ${noun.many}: ${passed} of ${all} passed`;
  return made < all
    ? `Making the ${noun.many}: ${made} of ${all} drafted`
    : `${every} ${noun.many} are drafted`;
}

const NOTHING_WAITS = 'Nothing is waiting on you.';

/*
 * A finished job names what it delivered, else what it made; it never reads as failed.
 */
function finishedText({ files, fileNoun }: Parts): string {
  const delivered = files.filter((part) => part.state === 'delivered');
  const made = madeParts(mainFiles(files)).length;
  if (delivered.length > 0) {
    return `Finished: ${countText(delivered.length, fileNounOf(delivered))} delivered`;
  }
  if (made === 0) return 'Finished';
  return `Finished: ${countText(made, fileNoun)} ${made === 1 ? 'is' : 'are'} ready`;
}

/**
 * Says that a note opened the ended job again.
 */
export function reopenedText(guest: boolean): string {
  return guest ? 'Reopened for a note' : 'Reopened for your note';
}

function headlineOf(
  state: RunState,
  parts: Parts,
  guest: boolean,
): Pick<NowModel, 'phase' | 'headline' | 'sub'> {
  if (state.ended) return { phase: 'finished', headline: finishedText(parts), sub: NOTHING_WAITS };
  // Before a finished file exists, the progress of the job is the progress of its shots.
  const onPieces = parts.pieces.length > 0 && !hasFinishedFile(parts.files);
  const progress = onPieces
    ? progressText(state, parts.pieces, parts.pieceNoun)
    : progressText(state, mainFiles(parts.files), parts.fileNoun);
  if (state.stopped) {
    return { phase: 'stopped', headline: 'The job was stopped', sub: `Before that: ${progress}` };
  }
  const gate = state.openGates[0];
  if (state.paused) {
    const who = state.pausedBy === 'user' && !guest ? 'You paused the job.' : 'The job is paused.';
    // Only the user's pause holds the free work too.
    const held = state.pausedBy === 'user' ? 'Nothing new is made' : 'No paid work starts';
    const next =
      gate === undefined ? `${held} until it goes on.` : `A question is open: ${gate.title}`;
    return { phase: 'paused', headline: `Paused. ${progress}`, sub: `${who} ${next}` };
  }
  if (gate !== undefined) {
    const who = guest ? 'Waiting for an answer' : 'Waiting for your answer';
    return { phase: 'waiting', headline: `${who}: ${gate.title}`, sub: progress };
  }
  if (finalPassChanges(state).length > 0) {
    const sub =
      'The files changed after the approval, so nothing ships until they are approved again.';
    return { phase: 'waiting', headline: progress, sub };
  }
  if (state.reopened !== null) {
    return { phase: 'working', headline: reopenedText(guest), sub: progress };
  }
  return { phase: 'working', headline: progress, sub: NOTHING_WAITS };
}

/**
 * Builds the Now view of a run from its state, its events and the asset records. A page that does
 * not show the view asks for no `story`, and gets it with no steps and no news.
 */
export function buildNow(input: NowInput, story = true): NowModel {
  const { state, events, guest = false } = input;
  const logged = partsOf(input);
  const parts = finishedParts(logged, input);
  // The shots of a finished file that exists are in it, also when none has a file of its own. When
  // the plan does not say which shots each of several works has, those wait for the last of them.
  const inFiles = parts.oneWork
    ? hasFinishedFile(parts.files)
    : mainFiles(parts.files).every((part) => part.outputs.length > 0);
  const inFile = ({ file }: NowPart) =>
    file === null ? inFiles : hasFinishedFile(parts.files.filter((part) => part.id === file));
  parts.pieces = parts.pieces.map((part) =>
    part.outputs.length > 0 || !inFile(part)
      ? part
      : { ...part, state: 'inside', stateText: 'No separate file' },
  );
  const head = headlineOf(state, parts, guest);
  return {
    ...parts,
    ...head,
    layout: parts.oneWork ? 'one' : 'many',
    strip: parts.oneWork && hasRealTimes(parts.pieces),
    groups: groupsOf(parts),
    now: state.ended || state.stopped ? null : state.step,
    steps: story ? buildSteps(input, logged) : [],
    news: story ? newsLines(input, logged) : [],
    lastOutputAt:
      events.findLast((event) => event.type === 'asset.add' || event.type === 'version.add')?.at ??
      null,
    work: workLines(state, parts),
    results: resultsOf(input, logged),
    reopened: reopenedFor(state, parts),
    quietSince: (head.phase === 'working' ? events.at(-1)?.at : undefined) ?? null,
  };
}
