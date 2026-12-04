import { withLogLock } from '../log-lock.js';
import { readEvents } from '../log.js';
import { fold } from '../projection.js';
import { changesAfter } from '../rules/delivery.js';
import { type Gate, allowedAnswers, isPassingAnswer } from '../rules/gates.js';
import type { RunState } from '../run-state.js';
import { checkFinalFiles } from '../tools/assets.js';
import type { AnswerChannel, Author, StudioEvent } from '../schema/event.js';
import { type WriteResult, type WriterContext, refused, writeEvent } from '../writer.js';

/**
 * An answer at an open gate.
 */
export interface GateAnswer {
  /**
   * The run id.
   */
  run: string;
  /**
   * The gate to answer.
   */
  gate: Gate;
  /**
   * One of the gate options, `notes` or `reject` (see `allowedAnswers`).
   */
  answer: string;
  /**
   * A note with the answer.
   */
  note?: string;
  /**
   * Who decided: `user` when the user answered (also relayed by the agent).
   */
  by: Author;
  /**
   * Where the answer was given: the studio page or the CLI.
   */
  via: AnswerChannel;
  /**
   * The id of the last event of the run that the answering view showed. A pass of the final gate
   * is refused when what ships changed after it. A page pass of the final gate must send it; the
   * CLI relay (`gate resolve --by user`) has no view, so it sends none.
   */
  seen?: string;
}

/**
 * Records the answer at an open gate. The check and the write are one step under the log lock,
 * so two answers to one gate cannot both pass. Refused with `gate_not_open` when the gate is not
 * open, `answer_not_allowed` for an answer that is not one of its options, and `needs_user` for
 * an agent answer at an `ask` gate. A pass of the final gate with `seen` is refused with
 * `gate_changed` when a version, take, pick or check verdict changed after that event: the user
 * answered a run they did not see (see `changesAfter`). A page pass of the final gate with no
 * `seen` is refused with `gate_changed` too. Throws LogLockError when the lock stays busy.
 */
export function resolveGate(
  context: WriterContext,
  input: GateAnswer,
): WriteResult<'gate.resolve'> {
  const { run, gate, answer, note, by, via, seen } = input;
  return withLogLock(context.projectDir, () => {
    const events = readEvents(context.projectDir);
    const state = fold(events, run);
    const waiting = state.openGates.find((g) => g.gate === gate);
    if (waiting === undefined) {
      const others = state.openGates.map((g) => g.gate);
      return refused(
        'gate_not_open',
        `No ${gate} gate is open${others.length === 0 ? '' : ` (open: ${others.join(', ')})`}; open it first: mycs gate open ${gate} --title <question>, then mycs wait.`,
      );
    }
    const allowed = allowedAnswers(waiting);
    if (!allowed.includes(answer)) {
      return refused(
        'answer_not_allowed',
        `"${answer}" is not an answer of the ${gate} gate; answer with one of: ${allowed.join(', ')}.`,
      );
    }
    // A page pass names what the page showed; the CLI relay cannot, by design.
    if (gate === 'final' && isPassingAnswer(answer) && (via === 'page' || seen !== undefined)) {
      const changed =
        seen === undefined
          ? 'The page did not say which event it showed last, so your answer was not recorded: reload the page, look at the run as it is now, then answer the final gate again.'
          : changedSince(events, run, seen, state);
      if (changed !== null) return refused('gate_changed', changed);
    }
    // The pass binds the files the run recorded: other bytes under their names are refused.
    if (gate === 'final' && isPassingAnswer(answer)) {
      const files = checkFinalFiles(context.projectDir, state);
      if (files !== null) return refused(files.code, files.message);
    }
    const data = note === undefined ? { gate, answer, via } : { gate, answer, note, via };
    return writeEvent(context, { run, by, type: 'gate.resolve', data });
  });
}

// The refusal message when what ships changed after the event `seen` of the run, else null.
function changedSince(
  events: readonly StudioEvent[],
  run: string,
  seen: string,
  state: RunState,
): string | null {
  const again = 'look at the run as it is now, then answer the final gate again.';
  const at = events.findIndex((event) => event.run === run && event.id === seen);
  if (at === -1) {
    return `The page showed an event (${seen}) that is not in the log of run ${run}, so your answer was not recorded: reload the page, ${again}`;
  }
  const changes = changesAfter(state, fold(events.slice(0, at + 1), run));
  if (changes.length === 0) return null;
  return `The run changed after the page showed it: ${changes.join('; ')}. Your answer was not recorded: ${again}`;
}
