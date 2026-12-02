import type { CheckResult, RunState } from '../run-state.js';
import { countsAsAnswer, effectiveGateMode } from './gates.js';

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
