import type { OpenGate, RunState } from '../run-state.js';
import type { EventInput, Stage } from '../schema/event.js';
import { type Gate, STAGE_ORDER, allowedAnswers, effectiveGateMode } from './gates.js';

/**
 * A gate that waits for the user holds the run, and so does the user's pause.
 *
 * While a gate in `ask` mode is open and unanswered, the run cannot move past it: the agent (and
 * the studio on the agent's behalf) cannot enter a later stage, make a take, a version or a
 * delivery, pass or open another gate, or end the run. The agent is cooperative but can forget a
 * step; this rule makes forgetting fail with `gate_open` instead of skipping the user. A gate in
 * `auto` mode never waits, so it holds nothing.
 *
 * What stays allowed while a gate waits, and why:
 *
 * - reads (`status`, `wait`, `tools`, `--help`): they change nothing;
 * - `say`, `doc put`, `check record`, notes and `gate open` of the same gate: the agent may still
 *   tell the user what it does and revise what the gate shows, then ask again;
 * - `asset add` of a source (no slot): a source is input, and ships nowhere;
 * - the tools that only inform (`INFORMING_TOOLS`), without `--slot`: a transcript, a
 *   contact sheet or a probe report helps the agent answer the user's notes and ships nowhere;
 * - `pause`, `resume`, `stop`, `asset status`, `promise lock` and paid-call steps: they do not move
 *   the run forward, and their own rules (authority, spend, stops) guard them;
 * - every action of the user (`by: user`): the user decides; only the end is held for the user
 *   too, so an ended run never keeps a gate waiting.
 *
 * The user's pause holds the same steps, on a run with any budget, with the code `run_paused` until
 * the user resumes it: the page tells the user that nothing new is made meanwhile. It is wider than
 * a gate in three places: no gate opens at all, no work by hand starts (`work.start`), and nothing is
 * uploaded, also not on the user's earlier go, since a post cannot be taken back. The user may still
 * end the run. A pause by the agent or at a production stop (`by: studio`) holds paid calls only
 * (`checkPaidCall`).
 *
 * `writeEvent` checks every event with `checkEventHold`, and the tool runtime checks a tool before
 * it runs and before it writes with `checkToolHold`, so the CLI and the studio page share this one
 * rule.
 *
 * @module
 */

/**
 * The ids of the tools that only inform: their output is read by the agent and never ships (a
 * transcript, a contact sheet, a probe report). Every other tool makes or changes what ships (a
 * cut, a caption plan, a captioned version, a delivered file), so a waiting gate holds it. The
 * list names tool ids, not capabilities: a new tool on an informing capability (a paid
 * transcriber) is held until its id is added here.
 */
export const INFORMING_TOOLS: ReadonlySet<string> = new Set([
  'speech.transcribe',
  'frames.contact',
  'video.probe',
  'scene.detect',
  'video.search',
  // A search result and a fetched archive file are input, like `asset add` of a source.
  'source.search',
  'source.get',
]);

/**
 * The event types a waiting gate or the user's pause can hold. A writer reads the run state only
 * for these (and the authority types), so other appends stay cheap.
 */
export const HOLD_TYPES: ReadonlySet<EventInput['type']> = new Set([
  'stage.enter',
  'asset.add',
  'version.add',
  'run.end',
  'gate.open',
  'gate.resolve',
  'work.start',
  'upload.start',
]);

/**
 * The answer to a step while the run may be held: go on, a `run_paused` refusal while the user's
 * pause holds it, or a `gate_open` refusal whose message names the gate and its question. Each
 * message names the steps that unblock it.
 */
export type HoldDecision =
  { ok: true } | { ok: false; code: 'gate_open' | 'run_paused'; message: string };

/**
 * Returns the gates that wait for the user, in the order they opened: open, unanswered and in
 * `ask` mode. An open gate that the user set to `auto` since it opened does not wait.
 */
export function waitingGates(state: RunState): OpenGate[] {
  // The gate name is an open string in the log; an unknown name gets the preset's mode.
  return state.openGates.filter((open) => effectiveGateMode(state, open.gate as Gate) === 'ask');
}

/**
 * Decides whether an event may be written while the user's pause or a gate that waits for the user
 * holds the run (see the module comment for what is held). The pause is named first: an answer at a
 * gate does not lift it. `state` is the run state before the event.
 */
export function checkEventHold(state: RunState, event: EventInput): HoldDecision {
  if (isPausedByUser(state)) {
    const paused = pausedStep(state, event);
    if (paused !== null) return pauseRefusal(event.run, paused);
  }
  const waiting = waitingGates(state);
  const [first] = waiting;
  if (first === undefined) return { ok: true };
  const step = heldStep(state, event, waiting);
  return step === null ? { ok: true } : holdRefusal(first, step);
}

/**
 * Decides whether a tool may run while the user's pause or a gate that waits for the user holds the
 * run: only a tool that informs (`INFORMING_TOOLS`) and makes no take (`slot`) may. The runtime asks
 * before the tool starts and again when it returns, before anything is written, since the user can
 * pause and a gate can open while it runs.
 */
export function checkToolHold(
  state: RunState,
  run: string,
  tool: { id: string },
  slot: string | undefined,
): HoldDecision {
  if (slot === undefined && INFORMING_TOOLS.has(tool.id)) return { ok: true };
  const what = slot === undefined ? `run ${tool.id}` : `make a take for ${slot}`;
  if (isPausedByUser(state)) return pauseRefusal(run, what);
  const [first] = waitingGates(state);
  return first === undefined ? { ok: true } : holdRefusal(first, what);
}

function isPausedByUser(state: RunState): boolean {
  return state.paused && state.pausedBy === 'user';
}

// The step an event takes on a run the user paused, in the refusal's words, or null when it may go.
function pausedStep(state: RunState, event: EventInput): string | null {
  // An upload is always written as the user's (the authority rule), and the agent runs it.
  if (event.type === 'upload.start') return `upload ${event.data.asset}`;
  if (event.by === 'user') return null;
  // A tool that may run (`checkToolHold`) still records its work.
  if (event.type === 'work.start') return event.data.tool === undefined ? 'start new work' : null;
  return heldStep(state, event, []);
}

// The step an event takes past the waiting gates, in the refusal's words, or null when it may go.
function heldStep(state: RunState, event: EventInput, waiting: readonly OpenGate[]): string | null {
  if (event.by === 'user' && event.type !== 'run.end') return null;
  switch (event.type) {
    case 'stage.enter':
      return isLaterStage(state, event.data.stage) ? `enter ${event.data.stage}` : null;
    case 'asset.add':
      if (event.data.deliver !== undefined) return 'deliver a file';
      return event.data.slot === undefined ? null : `make a take for ${event.data.slot}`;
    case 'version.add':
      return `record a version of ${event.data.deliverable}`;
    case 'run.end':
      return 'end';
    case 'gate.open':
    case 'gate.resolve':
      // The waiting gate itself may be opened again; its answer is the authority rule's call.
      return waiting.some((open) => open.gate === event.data.gate)
        ? null
        : `open or pass the ${event.data.gate} gate`;
    default:
      return null;
  }
}

/**
 * Tells whether a stage comes after the one the run is in; before the first, every stage does.
 */
export function isLaterStage(state: RunState, stage: Stage): boolean {
  const now = state.stage === null ? -1 : STAGE_ORDER.indexOf(state.stage);
  return STAGE_ORDER.indexOf(stage) > now;
}

function pauseRefusal(run: string, step: string): HoldDecision {
  return {
    ok: false,
    code: 'run_paused',
    message: [
      `The user paused the run ${run}, so it cannot ${step} until the user resumes it.`,
      `To unblock: wait for the user: mycs wait --run ${run} (it returns when they resume); or, when they tell you to go on, relay it: mycs resume --run ${run} --by user.`,
      `While the run is paused you may still read (mycs status), write to the feed (mycs say), revise a document (mycs doc put), answer notes (mycs note reply), show a result (mycs show), end open work (mycs work end), and run the tools that only inform (speech.transcribe, frames.contact, video.probe) without --slot.`,
    ].join(' '),
  };
}

function holdRefusal(open: OpenGate, step: string): HoldDecision {
  const { gate, title } = open;
  return {
    ok: false,
    code: 'gate_open',
    message: [
      `The ${gate} gate waits for the user ("${title}"), so the run cannot ${step} yet.`,
      `To unblock: ask the user, then relay their answer: mycs gate resolve ${gate} <answer> --by user (answers: ${allowedAnswers(open).join(', ')}); or, when the user answers on the page, wait for it: mycs wait.`,
      `While the gate waits you may still read (mycs status), write to the feed (mycs say), revise what the gate shows (mycs doc put, then mycs gate open ${gate} again), record checks, and run the tools that only inform (speech.transcribe, frames.contact, video.probe) without --slot.`,
    ].join(' '),
  };
}
