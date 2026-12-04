import type { RunState } from '../run-state.js';
import type { EventInput } from '../schema/event.js';
import { committedUsd, usdText } from '../money.js';
import { isSwapPending } from './promise.js';

/**
 * Why production stops.
 */
export type StopCode = 'over_budget' | 'takes_failed' | 'promise_swapped';

/**
 * A production stop: a code for code that branches on it and one line for the user.
 */
export interface ProductionStop {
  /**
   * The reason.
   */
  code: StopCode;
  /**
   * One line for the user.
   */
  message: string;
}

/**
 * The takes of one slot that may fail their checks before production stops.
 */
export const MAX_FAILED_TAKES = 2;

/**
 * The review rounds per deliverable before the studio proposes a new brief.
 */
export const REVIEW_ROUNDS_SOFT_LIMIT = 3;

/**
 * Tells whether production must stop, and why. The first of these that holds gives the stop:
 *
 * - `over_budget`: settled + reserved spend is more than the budget.
 * - `takes_failed`: the latest `MAX_FAILED_TAKES` takes of a slot each have a check whose latest
 *   verdict is `fail`, and no take of that slot is picked. A newer take with no failed check, or
 *   a pick of any take of the slot, clears it.
 * - `promise_swapped`: the promise changed and the concept and budget are not approved again.
 *
 * Returns null when production can go on.
 */
export function productionStop(state: RunState): ProductionStop | null {
  const committed = committedUsd(state);
  if (state.budgetUsd !== null && committed > state.budgetUsd) {
    return {
      code: 'over_budget',
      message: `Spend is ${usdText(committed)}, over the ${usdText(state.budgetUsd)} budget.`,
    };
  }
  const failedAssets = new Set(
    Object.values(state.checks)
      .filter((check) => check.verdict === 'fail' && check.asset !== undefined)
      .map((check) => check.asset),
  );
  for (const [slot, takes] of Object.entries(state.slots)) {
    if (takes.some((take) => state.assets[take] === 'picked')) continue;
    const latest = takes.slice(-MAX_FAILED_TAKES);
    if (latest.length === MAX_FAILED_TAKES && latest.every((take) => failedAssets.has(take))) {
      return {
        code: 'takes_failed',
        message: `The last ${MAX_FAILED_TAKES} takes for ${slot} failed their checks (${latest.join(', ')}).`,
      };
    }
  }
  if (isSwapPending(state)) {
    return {
      code: 'promise_swapped',
      message: 'The promise changed; approve the concept and budget again to go on.',
    };
  }
  return null;
}

/**
 * Counts the review rounds of one deliverable: the versions added for it. `overSoftLimit` is
 * true past `REVIEW_ROUNDS_SOFT_LIMIT` rounds (from the fourth version on); the studio then
 * proposes a new brief.
 */
export function reviewRounds(
  state: RunState,
  deliverable: string,
): { rounds: number; overSoftLimit: boolean } {
  const rounds = state.versions[deliverable]?.length ?? 0;
  return { rounds, overSoftLimit: rounds > REVIEW_ROUNDS_SOFT_LIMIT };
}

/**
 * The event types a stopped run refuses (see `checkStoppedRun`). A writer reads the run state
 * for these, so other appends stay cheap.
 */
export const STOPPED_TYPES: ReadonlySet<EventInput['type']> = new Set(['run.resume', 'gate.open']);

/**
 * The answer to a step on a stopped run: go on, or a `run_stopped` refusal.
 */
export type StoppedDecision = { ok: true } | { ok: false; code: 'run_stopped'; message: string };

/**
 * Decides whether an event may be written on a stopped run. A stop is final: a `run.resume`
 * (also by the user) would show a run as active that delivers nothing more, so it is refused
 * and names a new run as the next step; a `gate.open` is refused too, so a stopped run never
 * shows a gate that waits (the projection closes the open gates at `run.stop`). `state` is the
 * run state before the event.
 */
export function checkStoppedRun(state: RunState, event: EventInput): StoppedDecision {
  if (!state.stopped || !STOPPED_TYPES.has(event.type)) return { ok: true };
  const step = event.type === 'run.resume' ? 'it cannot be resumed' : 'no gate opens on it';
  return {
    ok: false,
    code: 'run_stopped',
    message: `The run ${event.run} is stopped, and a stop is final: ${step}. To go on with the job, start a new run: mycs run start --title "<title>" --size <size>.`,
  };
}
