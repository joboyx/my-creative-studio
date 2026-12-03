import type { OpenGate, ResolvedGate, RunState } from '../run-state.js';
import type { GateMode, GatePreset, Stage } from '../schema/event.js';

/**
 * The gates of a run, in the order a run meets them.
 */
export const GATES = [
  'brief',
  'concept-and-budget',
  'storyboard',
  'pilot-take',
  'version',
  'final',
] as const;

/**
 * The name of one gate.
 */
export type Gate = (typeof GATES)[number];

/**
 * The answer that sends a gate back with notes; it does not pass the gate.
 */
export const NOTES = 'notes';

/**
 * The answer that rejects what the gate shows; it does not pass the gate.
 */
export const REJECT = 'reject';

/**
 * The answer the studio records when it passes a gate in `auto` mode instead of asking. It
 * passes the gate like any answer other than `notes` and `reject`.
 */
export const AUTO = 'auto';

/**
 * The answer of a gate opened with no options.
 */
export const APPROVE = 'approve';

/**
 * Returns the answers an open gate accepts: its options, plus `notes` and `reject`. A gate
 * opened with no options accepts `approve`, `notes` and `reject`.
 */
export function allowedAnswers(open: Pick<OpenGate, 'options'>): string[] {
  const options = open.options.length === 0 ? [APPROVE] : open.options;
  return [...new Set([...options, NOTES, REJECT])];
}

/**
 * Tells whether a gate answer passes the gate. Every answer except `notes` and `reject` passes:
 * `approve`, and the pick of a choice gate (the `concept-and-budget` gate answers with the id of
 * the picked concept).
 */
export function isPassingAnswer(answer: string): boolean {
  return answer !== NOTES && answer !== REJECT;
}

/**
 * The provider name of generation that runs on the user's own machine and costs nothing.
 */
export const LOCAL_PROVIDER = 'local';

/**
 * Tells whether the run makes paid generation calls. This is a fact of the run, not a flag: it
 * is true when the provider of the locked promise is not `local`. Before the promise is locked it
 * is true, the safe side: the gates that guard money ask until the run shows it is free.
 */
export function isPaidGeneration(state: RunState): boolean {
  return state.promise === null || state.promise.provider !== LOCAL_PROVIDER;
}

/**
 * The preset with no `gates` in the run yet: Checkpoints, the default of the design.
 */
export const DEFAULT_PRESET: GatePreset = 'checkpoints';

/*
 * The preset table of the design. Steer asks at every gate and Autopilot at none. Checkpoints
 * asks at the concept and budget, at the storyboard when generation is paid, and at the final.
 */
function presetMode(preset: GatePreset, gate: Gate, state: RunState): GateMode {
  if (preset === 'steer') return 'ask';
  if (preset === 'autopilot') return 'auto';
  if (gate === 'concept-and-budget' || gate === 'final') return 'ask';
  if (gate === 'storyboard') return isPaidGeneration(state) ? 'ask' : 'auto';
  return 'auto';
}

/**
 * Returns the mode of one gate: the mode the user set for that gate with `gates.set`, else the
 * mode the preset gives it (see `isPaidGeneration` for the storyboard gate of Checkpoints).
 */
export function effectiveGateMode(state: RunState, gate: Gate): GateMode {
  return state.gates.modes[gate] ?? presetMode(state.gates.preset ?? DEFAULT_PRESET, gate, state);
}

/**
 * Tells whether an answer counts at a gate in the given mode. At an `ask` gate only the user
 * decides: a `user` answer counts, and so does the studio's `auto` answer (recorded while the
 * gate was `auto`). An agent answer counts only at an `auto` gate, so an agent cannot approve
 * for the user.
 */
export function countsAsAnswer(resolved: ResolvedGate, mode: GateMode): boolean {
  if (resolved.by === 'user') return true;
  if (resolved.by === 'studio' && resolved.answer === AUTO) return true;
  return mode === 'auto';
}

/**
 * The stage each gate closes: the run waits at the gate at the end of that stage.
 */
export const GATE_STAGE: Record<Gate, Stage> = {
  brief: 'W0',
  'concept-and-budget': 'W1',
  storyboard: 'W2',
  'pilot-take': 'W3',
  version: 'W4',
  final: 'W5',
};

/**
 * The production stages in the order a run goes through them.
 */
export const STAGE_ORDER: readonly Stage[] = ['W0', 'W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7'];

/**
 * Tells whether a gate has passed. A gate that is open again (a `gate.open` after its last
 * answer) has not passed. Else:
 *
 * - only answers that count (`countsAsAnswer`: at an `ask` gate, the user's or the studio's
 *   `auto`) are read; an agent answer at an `ask` gate is ignored;
 * - a gate with an answer has passed when its latest such `gate.resolve` has a passing answer
 *   (`isPassingAnswer`: anything but `notes` and `reject`). A `notes` or `reject` answer holds
 *   the gate, also after the gate turns `auto`;
 * - a gate with no answer has passed when it is `auto` and the run has entered a stage later
 *   than the stage the gate closes (`GATE_STAGE`), for example W2 or later for
 *   `concept-and-budget`. A run that skips stages (a Quick job goes from the brief to W3) passes
 *   the auto gates of the stages it skipped.
 */
export function isGatePassed(state: RunState, gate: Gate): boolean {
  if (state.openGates.some((open) => open.gate === gate)) return false;
  const mode = effectiveGateMode(state, gate);
  const latest = state.resolvedGates.findLast(
    (resolved) => resolved.gate === gate && countsAsAnswer(resolved, mode),
  );
  if (latest !== undefined) return isPassingAnswer(latest.answer);
  if (mode !== 'auto') return false;
  const closes = STAGE_ORDER.indexOf(GATE_STAGE[gate]);
  return state.stages.some((stage) => STAGE_ORDER.indexOf(stage) > closes);
}
