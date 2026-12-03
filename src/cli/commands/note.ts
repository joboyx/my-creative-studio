import { type Command, InvalidArgumentError } from 'commander';
import { addNote, answerNote } from '../../core/actions/note.js';
import { readEvents } from '../../core/log.js';
import { fold } from '../../core/projection.js';
import { isNoteOpen, sortedNotes, versionOf } from '../../core/review.js';
import type { NoteState, RunState } from '../../core/run-state.js';
import type { Author } from '../../core/schema/event.js';
import { existingProjectDir, runContext, selectRun, unwrap } from '../context.js';
import { byOption, example } from '../help.js';
import { CliError, parseNonEmpty, printEvent, printJson } from '../output.js';

interface AddOptions {
  asset: string;
  at?: number;
  to?: number;
  region?: { x: number; y: number; w: number; h: number };
  by: Author;
}

interface ListOptions {
  open?: boolean;
  deliverable?: string;
  json?: boolean;
}

/**
 * Parses a time in seconds: 0 or more.
 */
function parseSeconds(value: string): number {
  const number = Number(value);
  if (value.trim() === '' || !Number.isFinite(number) || number < 0) {
    throw new InvalidArgumentError('must be a time in seconds, 0 or more.');
  }
  return number;
}

/**
 * Parses a region `x,y,w,h`: four fractions of the frame size from 0 to 1.
 */
function parseRegion(value: string): { x: number; y: number; w: number; h: number } {
  const parts = value.split(',').map((part) => Number(part.trim()));
  if (parts.length !== 4 || parts.some((part) => !Number.isFinite(part) || part < 0 || part > 1)) {
    throw new InvalidArgumentError(
      'must be x,y,w,h: four fractions of the frame from 0 to 1, such as 0.1,0.6,0.8,0.3.',
    );
  }
  const [x, y, w, h] = parts as [number, number, number, number];
  return { x, y, w, h };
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
 * Registers `mycs note add`, `mycs note reply` and `mycs note list`: the review notes of a run.
 */
export function register(program: Command): void {
  const group = program
    .command('note')
    .description('Review notes: the user pins them to a version, the agent answers each one');
  example(group, 'mycs note list --open --json');

  const add = group
    .command('add')
    .description(
      "Pin the user's note to an asset (a version) at a time, a time range or a region; --by user only",
    )
    .argument('<text>', "the note, in the user's own words")
    .requiredOption('--asset <id>', 'the asset the note is about, usually a version (as_...)')
    .option('--at <seconds>', 'the time in the asset', parseSeconds)
    .option('--to <seconds>', 'the end of a time range that starts at --at', parseSeconds)
    .option(
      '--region <x,y,w,h>',
      'the area of the frame or image, as fractions of its size (0 to 1)',
      parseRegion,
    )
    .addOption(byOption(true))
    .action((text: string, options: AddOptions, self: Command) => {
      const context = runContext(self);
      const event = unwrap(
        addNote(context, {
          run: context.run,
          asset: options.asset,
          text,
          by: options.by,
          ...(options.at === undefined ? {} : { at_s: options.at }),
          ...(options.to === undefined ? {} : { end_s: options.to }),
          ...(options.region === undefined ? {} : { region: options.region }),
        }),
      );
      printEvent(event, { note: event.data.note });
    });
  example(
    add,
    'mycs note add "The caption covers the face here" --asset as_01JD0000000000000000000000 --at 2.5 --region 0.1,0.6,0.8,0.3 --by user',
  );

  const reply = group
    .command('reply')
    .description(
      'Answer a note: what changed, or why not; --addressed-in names the version that resolves it',
    )
    .argument('<note>', 'the note id (nt_...)')
    .argument('<text>', 'what you did about the note')
    .option(
      '--addressed-in <version>',
      'the version number of the same deliverable that resolves the note, such as 2',
      (value: string) => {
        const number = Number(value.replace(/^v/, ''));
        if (!Number.isInteger(number) || number < 1) {
          throw new InvalidArgumentError('must be a version number, such as 2.');
        }
        return number;
      },
    )
    .action((note: string, text: string, options: { addressedIn?: number }, self: Command) => {
      const context = runContext(self);
      const event = unwrap(
        answerNote(context, {
          run: context.run,
          note,
          text,
          by: 'agent',
          ...(options.addressedIn === undefined ? {} : { addressedIn: options.addressedIn }),
        }),
      );
      printEvent(event, {
        note,
        ...(options.addressedIn === undefined ? {} : { addressed_in: options.addressedIn }),
      });
    });
  example(
    reply,
    'mycs note reply nt_01JD0000000000000000000000 "Moved the captions up" --addressed-in 2',
  );

  const list = group
    .command('list')
    .description('List the review notes of the run with their answers, by round and time')
    .option('--open', 'only the notes that wait for an answer')
    .option('--deliverable <name>', 'only the notes on versions of this deliverable', parseNonEmpty)
    .option('--json', 'print one JSON line for agents and scripts')
    .action((options: ListOptions, self: Command) => {
      const events = readEvents(existingProjectDir(self));
      const run = selectRun(self, events);
      if (run === undefined) {
        throw new CliError(
          'no run yet',
          'start one with mycs run start --title <title> --size <size>',
        );
      }
      const state = fold(events, run);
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
    });
  example(list, 'mycs note list --open --json');
}
