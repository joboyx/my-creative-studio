import type { RunState } from '../run-state.js';
import { isGatePassed } from './gates.js';
import { committedForProvider, committedUsd, roundUsd, usdText } from '../money.js';
import { isSwapPending } from './promise.js';
import { productionStop } from './stops.js';

/**
 * Why the studio refuses a paid call.
 */
export type SpendRefusalCode =
  | 'run_stopped'
  | 'run_paused'
  | 'size_quick'
  | 'concept_gate_not_passed'
  | 'promise_swapped'
  | 'production_stopped'
  | 'over_budget'
  | 'over_provider_cap';

/*
 * The unblock steps the refusal messages end with: each refusal tells the agent what to do next.
 */
const APPROVE_STEP =
  'ask the user at the gate: mycs gate open concept-and-budget --title <question>, then mycs wait.';
const RAISE_BUDGET_STEP = 'ask the user to raise it: mycs budget set <usd> --by user.';

/**
 * Returns the canonical name of a provider: trimmed and lowercase, so `Replicate` and
 * `replicate ` are one provider for the log and for the `spend_caps` keys.
 */
export function canonicalProvider(name: string): string {
  return name.trim().toLowerCase();
}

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
 * 2. `run_paused`: the run is paused; resume it first.
 * 3. `size_quick`: the run is a `quick` job, which makes no paid generation.
 * 4. `concept_gate_not_passed`: the `concept-and-budget` gate has not passed.
 * 5. `promise_swapped`: the promise changed after the last `concept-and-budget` approval.
 * 6. `production_stopped`: `productionStop` gives a stop (spend already over budget, or the
 *    takes of a slot failed); the message names it.
 * 7. `over_budget`: settled + reserved + the call would be more than the budget. A run with no
 *    budget yet (no `run.start`) has a budget of $0.
 * 8. `over_provider_cap`: settled + reserved for the provider + the call would be more than the
 *    cap of that provider in `caps`. A provider with no entry has no cap. Provider names and
 *    cap keys compare by `canonicalProvider`.
 */
export function checkPaidCall(
  state: RunState,
  call: PaidCall,
  caps: Record<string, number> = {},
): SpendDecision {
  const what = `${usdText(call.usd)} for ${call.provider}`;
  if (state.stopped || state.ended) {
    const how = state.ended ? 'ended' : 'stopped';
    return refuse(
      'run_stopped',
      `The run has ${how}, so no paid call can start; start a new run: mycs run start.`,
    );
  }
  if (state.paused) {
    return refuse(
      'run_paused',
      `The run is paused, so no paid call can start (${what} refused); ask the user, then resume it: mycs resume --by user.`,
    );
  }
  if (state.size === 'quick') {
    return refuse(
      'size_quick',
      'Paid generation needs a standard or full job; start a new run with --size standard.',
    );
  }
  if (!isGatePassed(state, 'concept-and-budget')) {
    return refuse(
      'concept_gate_not_passed',
      `No paid call before the user approves the concept and budget (${what} refused); ${APPROVE_STEP}`,
    );
  }
  if (isSwapPending(state)) {
    return refuse(
      'promise_swapped',
      `The promise changed after the concept and budget were approved (${what} refused); ${APPROVE_STEP}`,
    );
  }
  const stop = productionStop(state);
  if (stop !== null) {
    return refuse(
      'production_stopped',
      `Production is stopped: ${stop.message} ${stop.code === 'over_budget' ? RAISE_BUDGET_STEP : 'Ask the user how to go on: pick a take, or change the plan.'}`,
    );
  }
  const budget = state.budgetUsd ?? 0;
  const committed = committedUsd(state);
  if (roundUsd(committed + call.usd) > budget) {
    return refuse(
      'over_budget',
      `${what} would bring the run to ${usdText(roundUsd(committed + call.usd))}, over its ${usdText(budget)} budget (${usdText(committed)} already spent or reserved); ${RAISE_BUDGET_STEP}`,
    );
  }
  const provider = canonicalProvider(call.provider);
  const cap = Object.entries(caps).find(([key]) => canonicalProvider(key) === provider)?.[1];
  if (cap !== undefined) {
    const used = committedForProvider(state, provider);
    if (roundUsd(used + call.usd) > cap) {
      return refuse(
        'over_provider_cap',
        `${what} would bring it to ${usdText(roundUsd(used + call.usd))}, over its ${usdText(cap)} cap (${usdText(used)} already spent or reserved); ask the user to raise spend_caps.${provider} in the home settings.json.`,
      );
    }
  }
  return { ok: true };
}

function refuse(code: SpendRefusalCode, message: string): SpendDecision {
  return { ok: false, code, message };
}
