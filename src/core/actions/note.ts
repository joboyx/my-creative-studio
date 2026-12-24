import { withLogLock } from '../log-lock.js';
import { readEvents } from '../log.js';
import { fold } from '../projection.js';
import { type NotePin, notePinProblem, openUserNotes, versionOf } from '../review.js';
import type { Author } from '../schema/event.js';
import { newNoteId } from '../schema/ids.js';
import { type WriteResult, type WriterContext, refused, writeEvent } from '../writer.js';

/**
 * A review note to pin to an asset of a run.
 */
export interface NewNote extends NotePin {
  /**
   * The run id.
   */
  run: string;
  /**
   * The asset the note is pinned to: a version (or a take) of the run.
   */
  asset: string;
  /**
   * The note text, in the user's words.
   */
  text: string;
  /**
   * Who wrote it: `user` (on the page, or relayed by the agent). An agent note is refused with
   * `needs_user`.
   */
  by: Author;
}

/**
 * Pins a review note to an asset of the run. Refused with `note_empty` for an empty text,
 * `asset_not_found` for an asset the run has not added, `note_pin_invalid` for a time range or
 * region that does not fit (see `notePinProblem`), and `needs_user` for an agent note. Notes may
 * be written while a gate waits: they inform the next version and move the run nowhere.
 *
 * A note on an ended run opens it again: a `run.reopen` that names the note follows it, and the run
 * goes on with its files, versions and answers as they were. A stop is final, so a note on a
 * stopped run is only saved. The check and the writes are one step under the log lock.
 */
export function addNote(context: WriterContext, input: NewNote): WriteResult<'note.add'> {
  const { run, asset, text, by, at_s, end_s, region } = input;
  return withLogLock(context.projectDir, () => {
    if (text.trim() === '') {
      return refused(
        'note_empty',
        'A note needs text: write what should change, then pin it again.',
      );
    }
    const state = fold(readEvents(context.projectDir), run);
    if (state.assets[asset] === undefined) {
      return refused(
        'asset_not_found',
        `No asset ${asset} in run ${run}; pin the note to a version of this run: mycs status names them, or use the asset_id a tool printed.`,
      );
    }
    const problem = notePinProblem({ at_s, end_s, region });
    if (problem !== null) {
      return refused(
        'note_pin_invalid',
        `The note's pin does not fit: ${problem}. Pin it again with --at <seconds> [--to <seconds>] [--region x,y,w,h].`,
      );
    }
    const data = {
      note: newNoteId(),
      asset,
      text: text.trim(),
      ...(at_s === undefined ? {} : { at_s }),
      ...(end_s === undefined ? {} : { end_s }),
      ...(region === undefined ? {} : { region }),
    };
    const written = writeEvent(context, { run, by, type: 'note.add', data });
    if ('ok' in written) reopenForNote(context, run);
    return written;
  });
}

/**
 * Opens an ended run again for the user's latest note that waits for an answer, also when that note
 * is older than the end: the `run.reopen` is the user's, since only their note causes it. Writes
 * nothing on a run that goes on, on a stopped one, and with no such note. The check and the write
 * are one step under the log lock, so two callers write one event. Returns whether it opened the
 * run.
 */
export function reopenForNote(context: WriterContext, run: string): boolean {
  return withLogLock(context.projectDir, () => {
    const state = fold(readEvents(context.projectDir), run);
    const note = openUserNotes(state).at(-1);
    if (!state.ended || state.stopped || note === undefined) return false;
    const data = { note: note.note };
    return 'ok' in writeEvent(context, { run, by: 'user', type: 'run.reopen', data });
  });
}

/**
 * An answer to a review note.
 */
export interface NoteReply {
  /**
   * The run id.
   */
  run: string;
  /**
   * The note id (`nt_...`).
   */
  note: string;
  /**
   * What the agent did, or why it did not act on the note.
   */
  text: string;
  /**
   * The version of the note's deliverable that resolves the note.
   */
  addressedIn?: number;
  /**
   * Who answers.
   */
  by: Author;
}

/**
 * Answers a review note, and with `addressedIn` marks it resolved by that version. Refused with
 * `note_empty` for an empty text, `note_not_found` for a note the run does not have, and
 * `version_not_found` when the named version does not exist, is not later than the version the
 * note is pinned to, or the note is pinned to an asset that is no version. Answers may be written
 * while a gate waits. The check and the write are one step under the log lock.
 */
export function answerNote(context: WriterContext, input: NoteReply): WriteResult<'note.answer'> {
  const { run, note, text, addressedIn, by } = input;
  return withLogLock(context.projectDir, () => {
    if (text.trim() === '') {
      return refused(
        'note_empty',
        'An answer needs text: say what changed, or why the note was not acted on, then reply again.',
      );
    }
    const state = fold(readEvents(context.projectDir), run);
    const target = state.notes[note];
    if (target === undefined) {
      return refused(
        'note_not_found',
        `No note ${note} in run ${run}; list the notes with mycs note list, then reply with one of their ids.`,
      );
    }
    if (addressedIn !== undefined) {
      const pinned = target.asset === undefined ? null : versionOf(state, target.asset);
      if (pinned === null) {
        return refused(
          'version_not_found',
          `Note ${note} is not pinned to a version, so no version can address it; reply without --addressed-in.`,
        );
      }
      const numbers = (state.versions[pinned.deliverable] ?? []).map((entry) => entry.version);
      if (addressedIn <= pinned.version || !numbers.includes(addressedIn)) {
        const later = numbers.filter((number) => number > pinned.version);
        return refused(
          'version_not_found',
          `${pinned.deliverable} has no v${addressedIn} after v${pinned.version}, the version note ${note} is pinned to` +
            (later.length === 0
              ? `; make the next version first (captions.burn, or mycs version add ${pinned.deliverable} --asset <asset_id>), then reply with --addressed-in <its number>.`
              : `; versions after it: ${later.map((number) => `v${number}`).join(', ')}.`),
        );
      }
    }
    const data = {
      note,
      text: text.trim(),
      ...(addressedIn === undefined ? {} : { addressed_in: addressedIn }),
    };
    return writeEvent(context, { run, by, type: 'note.answer', data });
  });
}
