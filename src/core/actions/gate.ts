import { withLogLock } from '../log-lock.js';
import { readEvents } from '../log.js';
import { fold } from '../projection.js';
import { type Gate, allowedAnswers } from '../rules/gates.js';
import type { AnswerChannel, Author } from '../schema/event.js';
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
}

/**
 * Records the answer at an open gate. The check and the write are one step under the log lock,
 * so two answers to one gate cannot both pass. Refused with `gate_not_open` when the gate is not
 * open, `answer_not_allowed` for an answer that is not one of its options, and `needs_user` for
 * an agent answer at an `ask` gate. Throws LogLockError when the lock stays busy.
 */
export function resolveGate(
  context: WriterContext,
  input: GateAnswer,
): WriteResult<'gate.resolve'> {
  const { run, gate, answer, note, by, via } = input;
  return withLogLock(context.projectDir, () => {
    const state = fold(readEvents(context.projectDir), run);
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
    const data = note === undefined ? { gate, answer, via } : { gate, answer, note, via };
    return writeEvent(context, { run, by, type: 'gate.resolve', data });
  });
}
