import type { RunState } from '../run-state.js';
import type { EventDataOf, EventInput } from '../schema/event.js';
import { type Gate, effectiveGateMode } from './gates.js';

/**
 * Who may decide.
 *
 * The agent runs the CLI in the user's own shell, so the CLI cannot prove who a person is.
 * `--by user` means "the agent relays the user's own words". The rules make the safe path the
 * default and every bypass explicit: no agent-authored event can change who decides or how much
 * may be spent. The changes below need `by: user`; the studio's own events (`by: studio`: an
 * `auto` answer at an auto gate, the gate settings of the home settings file, the pause at a
 * production stop) stay valid, because the studio writes them only on its own rules.
 *
 * The CLI refuses an agent-authored change before it writes it (exit 3, `needs_user`), and the
 * projection ignores one that is in the log anyway (defense in depth).
 *
 * @module
 */

/**
 * The run terms an agent-authored `run.start` gets: the strictest preset and no budget. The
 * agent cannot pick who decides or how much may be spent; the projection uses these terms
 * instead of the ones in the event.
 */
export const AGENT_RUN_TERMS: Pick<EventDataOf<'run.start'>, 'gates' | 'budget_usd'> = {
  gates: 'steer',
  budget_usd: 0,
};

/**
 * The event types that can need the user (see `needsUser`). A writer checks the run state only
 * for these, so other appends stay cheap.
 */
export const AUTHORITY_TYPES: ReadonlySet<EventInput['type']> = new Set([
  'run.start',
  'gates.set',
  'budget.set',
  'run.resume',
  'run.stop',
  'run.reopen',
  'gate.resolve',
  'note.add',
  'lesson.add',
  'lesson.promote',
  'upload.start',
]);

/**
 * Tells whether an event changes who decides or how much may be spent, so that only the user
 * (or the studio on its own rules) may write it. `state` is the run state before the event.
 *
 * - `run.start`: it sets the gate preset and the budget.
 * - `gates.set`: a preset or the mode of one gate.
 * - `budget.set`: a new budget.
 * - `run.resume` of a pause that the user or the studio (a production stop) made. A pause the
 *   agent made, the agent may resume.
 * - `run.stop`: a stop is final (no resume, no delivery after it), so it ends the user's job, and
 *   that is the user's call. The agent that cannot go on pauses the run (a pause can be undone)
 *   and asks. A rule in the CLI holds where a line in the skill can be missed. Unlike the other
 *   types, the projection still applies an agent stop that is already in a log: dropping it
 *   would reopen a stopped run.
 * - `run.reopen`: the user's own review note opens an ended run again (`addNote` writes both), so
 *   the agent that ended a run never undoes the end.
 * - `gate.resolve` at a gate whose mode is `ask`. This also covers the approval again of the
 *   concept and budget after a promise swap, which is a `concept-and-budget` answer.
 * - `note.add`: a review note is the user's judgement of the work; the agent answers notes
 *   (`note.answer`), it does not write them.
 * - `lesson.add` to the studio home: a home lesson changes every later job of the user, so the
 *   user decides it. The agent may write a lesson to the project it works in.
 * - `lesson.promote`: it moves a project lesson to the studio home, for the same reason.
 * - `upload.start`: an upload posts a file in the user's name, so only the user says go.
 */
export function needsUser(state: RunState, event: EventInput): boolean {
  switch (event.type) {
    case 'run.start':
    case 'gates.set':
    case 'budget.set':
    case 'run.stop':
    case 'run.reopen':
    case 'note.add':
    case 'lesson.promote':
    case 'upload.start':
      return true;
    case 'lesson.add':
      return event.data.layer === 'home';
    case 'run.resume':
      return state.paused && state.pausedBy !== 'agent';
    case 'gate.resolve':
      // The gate name is an open string in the log; an unknown name gets the preset's mode.
      return effectiveGateMode(state, event.data.gate as Gate) === 'ask';
    default:
      return false;
  }
}

/**
 * Tells whether the author of an event may write it: anyone may write an event that does not
 * need the user (`needsUser`); else only the user or the studio.
 */
export function hasAuthority(state: RunState, event: EventInput): boolean {
  return event.by !== 'agent' || !needsUser(state, event);
}

/**
 * The answer to an event the CLI is asked to write: go on, or a `needs_user` refusal whose
 * message names the step that unblocks it.
 */
export type AuthorityDecision = { ok: true } | { ok: false; code: 'needs_user'; message: string };

/**
 * Decides whether the CLI may write an event (see `hasAuthority`). `state` is the run state
 * before the event.
 */
export function checkAuthority(state: RunState, event: EventInput): AuthorityDecision {
  if (hasAuthority(state, event)) return { ok: true };
  return { ok: false, code: 'needs_user', message: refusalMessage(state, event) };
}

const RELAY = "ask the user, then run it again with --by user and the user's own answer";

function refusalMessage(state: RunState, event: EventInput): string {
  switch (event.type) {
    case 'run.start':
      return `Only the user picks the gate preset and the budget of a run: leave out --gates and --budget to use the home settings, or ${RELAY}: mycs run start ... --by user.`;
    case 'gates.set':
      return `Only the user changes which gates ask: ${RELAY}: mycs gates set ... --by user.`;
    case 'budget.set':
      return `Only the user changes the budget: ${RELAY}: mycs budget set <usd> --by user.`;
    case 'run.resume': {
      const who =
        state.pausedBy === 'studio'
          ? 'Production stopped and paused the run'
          : 'The user paused the run';
      return `${who}, so only the user can resume it: ${RELAY}: mycs resume --by user.`;
    }
    case 'run.stop':
      return `A stop is final: a stopped run cannot be resumed and delivers nothing more, so only the user stops a run. To hold the work, pause it (mycs pause --reason "<why>") and ask the user; to stop, ${RELAY}: mycs stop --by user --reason "<their reason>".`;
    case 'run.reopen':
      return `Only a review note from the user opens an ended run again: ask the user for it, then relay their own words: mycs note add "<their words>" --asset <id> --by user.`;
    case 'gate.resolve':
      return `The ${event.data.gate} gate asks the user and stays open; never answer for the user: ${RELAY}: mycs gate resolve ${event.data.gate} <answer> --by user.`;
    case 'note.add':
      return `Review notes come from the user (on the studio page, or in chat); never write one for the user: ask the user, then relay their own words: mycs note add "<their words>" --asset <id> --at <seconds> --by user. To answer a note, use mycs note reply.`;
    case 'lesson.add':
      return `A lesson in the studio home changes every later job of the user, so only the user puts one there: write it to this project (leave out --layer home), or ${RELAY}: mycs learn add "<rule>" --layer home --by user.`;
    case 'lesson.promote':
      return `Only the user moves a project lesson to the studio home, where it changes every later job: ${RELAY}: mycs learn promote ${event.data.lesson} --by user.`;
    case 'upload.start':
      return `An upload posts ${event.data.asset} to ${event.data.platform} in the user's name, so only the user says go: ask the user (name the file, the platform and the privacy), then ${RELAY}: mycs upload ${event.data.asset} --to ${event.data.platform} --title "<title>" --by user.`;
    default:
      return `Only the user can do this: ${RELAY}.`;
  }
}
