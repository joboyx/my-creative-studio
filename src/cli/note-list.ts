import { isNoteOpen, sortedNotes, versionOf } from '../core/review.js';
import type { NoteState, RunState } from '../core/run-state.js';
import { printJson } from './json-output.js';

/*
 * The output of `mycs note list`, shared by the command (`commands/note.ts`) and its fast path
 * (`read-fast.ts`), so both print the same.
 */

/**
 * The options of `mycs note list`.
 */
export interface NoteListOptions {
  /**
   * Only the notes that wait for an answer.
   */
  open?: boolean;
  /**
   * Only the notes on versions of this deliverable.
   */
  deliverable?: string;
  /**
   * Print one JSON line.
   */
  json?: boolean;
}

/**
 * One note as `mycs note list --json` prints it: the run format names, plus the deliverable and
 * version the note's asset is, and whether it waits for an answer.
 */
function noteLine(state: RunState, note: NoteState): Record<string, unknown> {
  const pinned = note.asset === undefined ? null : versionOf(state, note.asset);
  return {
    note: note.note,
    asset: note.asset ?? null,
    deliverable: pinned?.deliverable ?? null,
    version: pinned?.version ?? null,
    at_s: note.atS ?? null,
    end_s: note.endS ?? null,
    region: note.region ?? null,
    text: note.text,
    by: note.by,
    round: note.round,
    open: isNoteOpen(note),
    addressed_in: note.addressedIn ?? null,
    answers: note.answers.map((answer) => ({
      text: answer.text,
      by: answer.by,
      ...(answer.addressedIn === undefined ? {} : { addressed_in: answer.addressedIn }),
    })),
  };
}

function pinText(note: NoteState): string {
  if (note.atS === undefined) return 'no time';
  const range = note.endS === undefined ? `${note.atS} s` : `${note.atS}-${note.endS} s`;
  return note.region === undefined ? range : `${range}, region`;
}

/**
 * Prints the review notes of `run` (its state is `state`) as `mycs note list` does: one JSON line
 * with `json`, else one line per note and one per answer.
 */
export function printNoteList(state: RunState, run: string, options: NoteListOptions): void {
  const notes = sortedNotes(state).filter(
    (note) =>
      (options.open !== true || isNoteOpen(note)) &&
      (options.deliverable === undefined ||
        (note.asset !== undefined &&
          versionOf(state, note.asset)?.deliverable === options.deliverable)),
  );
  if (options.json === true) {
    printJson({ run, round: state.reviewRound, notes: notes.map((n) => noteLine(state, n)) });
    return;
  }
  if (notes.length === 0) {
    process.stdout.write(`No notes in round ${state.reviewRound} or before.\n`);
    return;
  }
  for (const note of notes) {
    const pinned = note.asset === undefined ? null : versionOf(state, note.asset);
    const on =
      pinned === null ? (note.asset ?? 'the run') : `${pinned.deliverable} v${pinned.version}`;
    const status = isNoteOpen(note)
      ? 'open'
      : note.addressedIn === undefined
        ? 'answered'
        : `addressed in v${note.addressedIn}`;
    process.stdout.write(
      `${note.note} · round ${note.round} · ${on} · ${pinText(note)} · ${status}: ${note.text}\n`,
    );
    for (const answer of note.answers) process.stdout.write(`  ${answer.by}: ${answer.text}\n`);
  }
}
