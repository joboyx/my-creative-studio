import type { CheckResult, RunState } from '../run-state.js';
import { APPROVE, type Gate, countsAsAnswer, effectiveGateMode } from './gates.js';

/**
 * The answer on the `final` gate by which the user accepts the checks that did not run.
 */
export const ACCEPT_NOT_RUN = 'accept-not-run';

/**
 * Returns the checks that block delivery, in the order they were first recorded:
 *
 * - every check whose latest verdict is `fail`;
 * - every check whose latest verdict is `not_run`, unless a `gate.resolve` on the `final` gate
 *   with the answer `accept-not-run` came after that result (an agent answer at an `ask` gate
 *   does not count, see `countsAsAnswer`). A check recorded again after the acceptance needs a
 *   new acceptance.
 *
 * A check that did not run never counts as a pass.
 */
export function deliveryBlockers(state: RunState): CheckResult[] {
  const mode = effectiveGateMode(state, 'final');
  const acceptances = state.resolvedGates
    .filter(
      (resolved) =>
        resolved.gate === 'final' &&
        resolved.answer === ACCEPT_NOT_RUN &&
        countsAsAnswer(resolved, mode),
    )
    .map((resolved) => resolved.index);
  const lastAcceptance = acceptances.length === 0 ? -1 : Math.max(...acceptances);
  return Object.values(state.checks).filter(
    (check) =>
      check.verdict === 'fail' || (check.verdict === 'not_run' && check.index > lastAcceptance),
  );
}

/**
 * Returns the answers of a gate the agent opens: the given options, plus `accept-not-run` at the
 * `final` gate while a check that did not run blocks delivery, so the user can accept it there.
 */
export function gateOptions(state: RunState, gate: Gate, options: readonly string[]): string[] {
  const notRun = deliveryBlockers(state).some((check) => check.verdict === 'not_run');
  if (gate !== 'final' || !notRun || options.includes(ACCEPT_NOT_RUN)) return [...options];
  // An empty list means "approve only"; keep approve when accept-not-run is added.
  const base = options.length === 0 ? [APPROVE] : options;
  return [...base, ACCEPT_NOT_RUN];
}

/**
 * The answer to a request to open the final gate or end the run: go on, or a `review_missing`
 * refusal.
 */
export type ReviewDecision = { ok: true } | { ok: false; code: 'review_missing'; message: string };

/**
 * The steps that need an independent review on a `standard` or `full` run, with the words the
 * refusal uses for them.
 */
const REVIEWED_STEPS = {
  'final-gate': { before: 'the final gate', retry: 'open the final gate again' },
  end: { before: 'the run can end', retry: 'end the run again' },
} as const;

/**
 * Decides whether the final gate may open or the run may end. A `standard` or `full` run needs
 * an independent review first: a `reviewed` check of the run, with any verdict. A `not_run`
 * review counts as there, and then blocks delivery until the user accepts it (see
 * `deliveryBlockers`). Both steps check it, so skipping the final gate cannot skip the review.
 */
export function checkReview(state: RunState, step: keyof typeof REVIEWED_STEPS): ReviewDecision {
  if (state.size !== 'standard' && state.size !== 'full') return { ok: true };
  if (Object.values(state.checks).some((check) => check.kind === 'reviewed')) return { ok: true };
  const { before, retry } = REVIEWED_STEPS[step];
  return {
    ok: false,
    code: 'review_missing',
    message: `A ${state.size} run needs an independent review before ${before}. Record it, also when the review could not run: mycs check record --asset <id> --kind reviewed --name <name> --verdict pass|fail|not_run, then ${retry}.`,
  };
}

/**
 * The answer to a request to end the run: go on, or a `delivery_blocked` refusal whose message
 * names the blocking checks and the steps that unblock them.
 */
export type DeliveryDecision =
  { ok: true } | { ok: false; code: 'delivery_blocked'; message: string };

/**
 * Decides whether the run may end: not while a check blocks delivery (see `deliveryBlockers`).
 */
export function checkDelivery(state: RunState): DeliveryDecision {
  const blockers = deliveryBlockers(state);
  if (blockers.length === 0) return { ok: true };
  const names = blockers.map((check) => `${check.name} (${check.verdict})`).join(', ');
  const steps: string[] = [];
  if (blockers.some((check) => check.verdict === 'fail')) {
    steps.push('fix what the failed checks found and run them again');
  }
  if (blockers.some((check) => check.verdict === 'not_run')) {
    const askFirst =
      effectiveGateMode(state, 'final') === 'auto'
        ? 'the final gate is auto, so the user sets it to ask first (mycs gates set --gate final --mode ask --by user), then '
        : '';
    steps.push(
      `to deliver without the checks that did not run, ${askFirst}open the final gate (mycs gate open final --title <question>) and the user answers ${ACCEPT_NOT_RUN} (mycs gate resolve final ${ACCEPT_NOT_RUN} --by user)`,
    );
  }
  return {
    ok: false,
    code: 'delivery_blocked',
    message: `Checks block delivery, so the run cannot end: ${names}. To unblock: ${steps.join('; ')}. To quit without delivery, use mycs stop.`,
  };
}
