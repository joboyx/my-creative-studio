import type { RunState } from '../run-state.js';
import { isGatePassed } from './gates.js';
import { committedForProvider, committedUsd, roundUsd, usdText } from '../money.js';
import { isSwapPending } from './promise.js';

/**
 * Why the studio refuses a paid call.
 */
export type SpendRefusalCode =
  | 'run_stopped'
  | 'concept_gate_not_passed'
  | 'promise_swapped'
  | 'over_budget'
  | 'over_provider_cap';

/**
 * A paid call the studio is asked to make.
 */
export interface PaidCall {
  /**
   * The provider of the call.
   */
  provider: string;
  /**
   * The estimated cost in US dollars, the amount the call would reserve.
   */
  usd: number;
}

/**
 * The answer to a paid call: go on, or a refusal with a code and a one-line message.
 */
export type SpendDecision =
  | { ok: true }
  | {
      ok: false;
      /**
       * The reason, for code that branches on it.
       */
      code: SpendRefusalCode;
      /**
       * One line for the user, with the dollar figures.
       */
      message: string;
    };

/**
 * Decides whether the run may make one paid call. The checks run in this order, and the first
 * that fails gives the refusal:
 *
 * 1. `run_stopped`: the run is stopped or ended.
 * 2. `concept_gate_not_passed`: the `concept-and-budget` gate has not passed.
 * 3. `promise_swapped`: the promise changed after the last `concept-and-budget` approval.
 * 4. `over_budget`: settled + reserved + the call would be more than the budget. A run with no
 *    budget yet (no `run.start`) has a budget of $0.
 * 5. `over_provider_cap`: settled + reserved for the provider + the call would be more than the
 *    cap of that provider in `caps`. A provider with no entry has no cap.
 */
export function checkPaidCall(
  state: RunState,
  call: PaidCall,
  caps: Record<string, number> = {},
): SpendDecision {
  if (state.stopped || state.ended) {
    const how = state.ended ? 'ended' : 'stopped';
    return refuse('run_stopped', `The run has ${how}, so no paid call can start.`);
  }
  if (!isGatePassed(state, 'concept-and-budget', { paidGeneration: true })) {
    return refuse(
      'concept_gate_not_passed',
      `No paid call before the concept and budget are approved (${usdText(call.usd)} for ${call.provider} refused).`,
    );
  }
  if (isSwapPending(state)) {
    return refuse(
      'promise_swapped',
      `The promise changed after the concept and budget were approved; approve them again before you spend ${usdText(call.usd)}.`,
    );
  }
  const budget = state.budgetUsd ?? 0;
  const committed = committedUsd(state);
  if (roundUsd(committed + call.usd) > budget) {
    return refuse(
      'over_budget',
      `${usdText(call.usd)} for ${call.provider} would bring the run to ${usdText(roundUsd(committed + call.usd))}, over its ${usdText(budget)} budget (${usdText(committed)} already spent or reserved).`,
    );
  }
  const cap = caps[call.provider];
  if (cap !== undefined) {
    const used = committedForProvider(state, call.provider);
    if (roundUsd(used + call.usd) > cap) {
      return refuse(
        'over_provider_cap',
        `${usdText(call.usd)} for ${call.provider} would bring it to ${usdText(roundUsd(used + call.usd))}, over its ${usdText(cap)} cap (${usdText(used)} already spent or reserved).`,
      );
    }
  }
  return { ok: true };
}

function refuse(code: SpendRefusalCode, message: string): SpendDecision {
  return { ok: false, code, message };
}
