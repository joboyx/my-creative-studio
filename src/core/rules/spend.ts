import type { RunState } from '../run-state.js';
import { isFreeRun, isGatePassed } from './gates.js';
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
  | 'promise_not_locked'
  | 'promise_mismatch'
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
  /**
   * Set for a generation call of a paid tool (`mycs run video.generate`), which the locked
   * promise binds. A reservation the agent makes by hand (`mycs spend reserve`) has none.
   */
  generation?: PaidGeneration;
}

/**
 * What a paid generation call makes and with which model, to compare with the locked promise.
 */
export interface PaidGeneration {
  /**
   * The capability of the call, such as `video.generate`.
   */
  capability: string;
  /**
   * The names the call's model goes by: its model list id and the provider's own model id. The
   * promise matches when its model is one of them.
   */
  models: readonly string[];
  /**
   * The capability of the promised model in the model list, or null when the promised model is
   * not in the list. Null binds every generation call to the promise.
   */
  promiseCapability: string | null;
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
 * 4. `over_budget`: the run is free (`isFreeRun`): it makes no paid call at all, also not one
 *    estimated at $0.
 * 5. `concept_gate_not_passed`: the `concept-and-budget` gate has not passed.
 * 6. `promise_swapped`: the promise changed after the last `concept-and-budget` approval.
 * 6a. `promise_not_locked`: a generation call (`call.generation`) before any `promise.lock`.
 * 6b. `promise_mismatch`: a generation call for the promised capability (or any generation call
 *    when the promised model is not in the model list) with another provider or model than the
 *    promise. A swap goes through `mycs promise lock`, which re-opens the gate (6).
 * 7. `production_stopped`: `productionStop` gives a stop (spend already over budget, or the
 *    takes of a slot failed); the message names it.
 * 8. `over_budget`: settled + reserved + the call would be more than the budget. A run with no
 *    budget yet (no `run.start`) has a budget of $0.
 * 9. `over_provider_cap`: settled + reserved for the provider + the call would be more than the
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
  if (isFreeRun(state)) {
    return refuse(
      'over_budget',
      `The run is free: its budget is $0, so no paid call can start (${what} refused). Go on without it, or ${RAISE_BUDGET_STEP} Then ask the user to approve the concept and budget: mycs gate open concept-and-budget --title <question>, then mycs wait.`,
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
  const bound = call.generation === undefined ? null : promiseRefusal(state, call, what);
  if (bound !== null) return bound;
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
        `${what} would bring it to ${usdText(roundUsd(used + call.usd))} in this run, over its ${usdText(cap)} cap per run (${usdText(used)} already spent or reserved in this run); ask the user to raise spend_caps.${provider} in the home settings.json.`,
      );
    }
  }
  return { ok: true };
}

const LOCK_STEP =
  'mycs promise lock --provider <provider> --model <model> --length <s> --format <format> --motion <motion>';

/*
 * The promise rules of a generation call: the promise must be locked, and a call for what the
 * promise covers must use the promised provider and model. A swap is the user's decision: the
 * agent locks the new promise, which re-opens the concept-and-budget gate.
 */
function promiseRefusal(state: RunState, call: PaidCall, what: string): SpendDecision | null {
  const generation = call.generation;
  if (generation === undefined) return null;
  const promise = state.promise;
  if (promise === null) {
    return refuse(
      'promise_not_locked',
      `No paid generation before the promise is locked (${what} refused); lock it at W1: ${LOCK_STEP}.`,
    );
  }
  const covered =
    generation.promiseCapability === null || generation.promiseCapability === generation.capability;
  if (!covered) return null;
  const sameProvider = canonicalProvider(promise.provider) === canonicalProvider(call.provider);
  if (sameProvider && generation.models.includes(promise.model)) return null;
  const [model = ''] = generation.models;
  return refuse(
    'promise_mismatch',
    `The locked promise is ${promise.provider}/${promise.model}; ${call.provider}/${model} would swap it (${what} refused). Use the promised model, or reopen the gate: lock the new promise (${LOCK_STEP}), then ask the user at the concept-and-budget gate.`,
  );
}

function refuse(code: SpendRefusalCode, message: string): SpendDecision {
  return { ok: false, code, message };
}
