import { statSync, watch } from 'node:fs';
import { join } from 'node:path';
import type { Command } from 'commander';
import { reopenForNote } from '../../core/actions/note.js';
import { startListening } from '../../core/listeners.js';
import { EVENTS_FILE, readEvents } from '../../core/log.js';
import { STUDIO_DIR } from '../../core/project-folder.js';
import { fold } from '../../core/projection.js';
import { allowedAnswers } from '../../core/rules/gates.js';
import type { RunState } from '../../core/run-state.js';
import type { StudioEvent } from '../../core/schema/event.js';
import { type RunContext, runContext } from '../context.js';
import { example } from '../help.js';
import { type OpenNote, openNotes, openNotesField } from '../note-list.js';
import { parsePositive, printJson } from '../output.js';

/**
 * The default wait in seconds: under the command time limit of common agent tools.
 */
export const DEFAULT_WAIT_S = 50;

/**
 * The quiet time after the user's last note before a wait returns the notes, in milliseconds: a
 * user who writes several notes in a row gets one new round, not one per note.
 */
export const NOTES_QUIET_MS = 15_000;

const POLL_MS = 1000;

/**
 * The longest time one timer can hold (a 32-bit number of milliseconds, about 24 days); a longer
 * wait sets its timer again.
 */
const MAX_TIMER_MS = 2 ** 31 - 1;

type WaitResult = Record<string, unknown> & {
  status: string;
  notes?: OpenNote[];
  open_notes?: OpenNote[];
};

interface RunLog {
  events: StudioEvent[];
  state: RunState;
}

function lastReason(events: readonly StudioEvent[], run: string, type: string): string | undefined {
  const event = events.findLast((e) => e.run === run && e.type === type);
  return (event?.data as { reason?: string } | undefined)?.reason;
}

/*
 * Reads the run, and reads the log again only when it grew: one wait can run for hours in the
 * background and looks every second.
 */
function runReader(context: RunContext): () => RunLog {
  const file = join(context.projectDir, EVENTS_FILE);
  let size = -1;
  let log: RunLog | null = null;
  return () => {
    const now = statSync(file).size;
    if (log === null || now !== size) {
      const events = readEvents(context.projectDir);
      log = { events, state: fold(events, context.run) };
      size = now;
    }
    return log;
  };
}

function resolvedResult(state: RunState): WaitResult {
  const latest = state.resolvedGates.at(-1);
  if (latest === undefined) {
    return {
      status: 'idle',
      hint: 'no gate is open; open one with mycs gate open',
      ...openNotesField(state),
    };
  }
  return {
    status: 'resolved',
    gate: latest.gate,
    answer: latest.answer,
    note: latest.note ?? null,
    ...openNotesField(state),
  };
}

/*
 * The user's notes on a job that a note opened again, or null when the wait has something else to
 * say. The gate answers from before the note are old news, and so are the automatic ones: an agent
 * that joins now would read one as the answer to a question of its own. An answer that the user
 * gave after the notes comes first; it carries them as `open_notes`.
 */
function reopenedResult(state: RunState): WaitResult | null {
  const { notes, newestAt } = openNotes(state);
  if (state.reopened === null || newestAt === null) return null;
  const answer = state.resolvedGates.findLast(({ by }) => by === 'user');
  const answered = answer !== undefined && answer.at > newestAt && answer.at > state.reopened.at;
  return answered ? null : { status: 'notes', notes };
}

function stoppedResult(context: RunContext, events: readonly StudioEvent[]): WaitResult {
  return { status: 'stopped', reason: lastReason(events, context.run, 'run.stop') ?? null };
}

/**
 * What a wait waits for: the result when it can end now (else null), and the result at the
 * timeout.
 */
interface Waiting {
  settled: () => WaitResult | null;
  atTimeout: () => WaitResult;
}

/*
 * Waits for the user's notes on a run that ended. A note opens the run again, and the wait goes on
 * until the user has been quiet for `NOTES_QUIET_MS`, so a burst of notes comes back together. A
 * note from before the end did not open the run, so the wait does it before it returns the notes:
 * the agent can act on them.
 */
function waitForNotes(context: RunContext, read: () => RunLog): Waiting {
  const given = (state: RunState, notes: OpenNote[]): WaitResult => {
    if (state.ended) reopenForNote(context, context.run);
    return { status: 'notes', notes };
  };
  return {
    settled: () => {
      const { events, state } = read();
      if (state.stopped) return stoppedResult(context, events);
      const { notes, newestAt } = openNotes(state);
      if (newestAt === null || Date.now() - Date.parse(newestAt) < NOTES_QUIET_MS) return null;
      return given(state, notes);
    },
    atTimeout: () => {
      const { state } = read();
      const { notes } = openNotes(state);
      if (notes.length > 0) return given(state, notes);
      return state.ended ? { status: 'ended' } : resolvedResult(state);
    },
  };
}

/*
 * Waits for the answer at the open gate. A stopped run ends the wait at once. A paused run blocks
 * until it resumes or a gate gets an answer, so the agent does not call wait in a tight loop. Else
 * the wait ends when no gate is open, with the user's open notes on a job they opened again. At the
 * timeout the run is still paused, or still waits at the oldest open gate, which the result names
 * with the answers it takes.
 */
function waitForAnswer(context: RunContext, read: () => RunLog): Waiting {
  const answersBefore = read().state.resolvedGates.length;
  return {
    settled: () => {
      const { events, state } = read();
      if (state.stopped) return stoppedResult(context, events);
      const answered = state.resolvedGates.length > answersBefore;
      if (state.paused) return answered ? resolvedResult(state) : null;
      if (state.openGates.length > 0) return null;
      return (answered ? null : reopenedResult(state)) ?? resolvedResult(state);
    },
    atTimeout: () => {
      const { events, state } = read();
      if (state.paused) {
        return { status: 'paused', reason: lastReason(events, context.run, 'run.pause') ?? null };
      }
      const open = state.openGates[0];
      return {
        status: 'waiting',
        gate: open?.gate ?? null,
        title: open?.title ?? null,
        options: open === undefined ? null : allowedAnswers(open),
      };
    },
  };
}

async function waitUntilSettled(context: RunContext, timeoutS: number): Promise<WaitResult> {
  const read = runReader(context);
  const { ended } = read().state;
  const { settled, atTimeout } = (ended ? waitForNotes : waitForAnswer)(context, read);
  const deadline = Date.now() + timeoutS * 1000;
  // The page says that an agent listens while this process waits, and then which notes it took.
  const listener = startListening(context.projectDir, context.run, deadline);
  let taken: OpenNote[] = [];
  try {
    const result = settled() ?? (await watchUntil(context, settled, atTimeout, deadline));
    taken = result.notes ?? result.open_notes ?? [];
    return result;
  } finally {
    listener.end(taken.map((note) => note.note));
  }
}

function watchUntil(
  context: RunContext,
  settled: () => WaitResult | null,
  atTimeout: () => WaitResult,
  deadline: number,
): Promise<WaitResult> {
  return new Promise((resolve, reject) => {
    // fs.watch gives a fast answer; the poll covers file systems where it misses events.
    const watcher = watch(join(context.projectDir, STUDIO_DIR), check);
    const poll = setInterval(check, POLL_MS);
    let timer = armTimeout();
    watcher.on('error', fail);
    function armTimeout(): NodeJS.Timeout {
      const left = Math.max(0, deadline - Date.now());
      return setTimeout(
        () => {
          if (Date.now() >= deadline) guarded(atTimeout);
          else timer = armTimeout();
        },
        Math.min(left, MAX_TIMER_MS),
      );
    }
    function check() {
      guarded(settled);
    }
    // A callback error (a bad log line) ends the wait and goes to the caller, not to the loop.
    function guarded(next: () => WaitResult | null) {
      let result: WaitResult | null;
      try {
        result = next();
      } catch (error) {
        fail(error);
        return;
      }
      if (result === null) return;
      cleanup();
      resolve(result);
    }
    function fail(error: unknown) {
      cleanup();
      reject(error);
    }
    function cleanup() {
      watcher.close();
      clearInterval(poll);
      clearTimeout(timer);
    }
  });
}

/**
 * Registers `mycs wait`: waits until no gate is open, the run stops, or the timeout. A paused run
 * blocks until it resumes, a gate gets an answer, or the timeout. On an ended run it waits for the
 * user's notes. Every result names the run.
 */
export function register(program: Command): void {
  const command = program
    .command('wait')
    .description(
      'Wait for the answer at the open gate, or for the user\'s notes on an ended run; call again on "waiting", "paused" or "ended"',
    )
    .option(
      '--timeout <seconds>',
      `the longest wait, hours for one left in the background; then it prints {"status":"waiting"}, {"status":"paused"} or {"status":"ended"} (default ${DEFAULT_WAIT_S})`,
      parsePositive,
    )
    .action(async (options: { timeout?: number }, self: Command) => {
      const context = runContext(self);
      const { status, ...result } = await waitUntilSettled(
        context,
        options.timeout ?? DEFAULT_WAIT_S,
      );
      // The run is named, since the next commands act on the newest run unless --run names this one.
      printJson({ status, run: context.run, ...result });
    });
  example(command, 'mycs wait --timeout 50', 'mycs wait --timeout 86400');
}
