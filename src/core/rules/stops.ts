import type { RunState } from '../run-state.js';
import type { EventInput } from '../schema/event.js';
import { committedUsd, usdText } from '../money.js';
import { INFORMING_TOOLS } from './gate-hold.js';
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
 * The event types a stopped run can refuse (see `checkStoppedRun`). A writer reads the run state
 * for these, so other appends stay cheap.
 */
export const STOPPED_TYPES: ReadonlySet<EventInput['type']> = new Set([
  'run.resume',
  'gate.open',
  'run.end',
  'asset.add',
  'version.add',
  'upload.start',
  'work.start',
]);

/**
 * The answer to a step on a stopped run: go on, or a `run_stopped` refusal.
 */
export type StoppedDecision = { ok: true } | { ok: false; code: 'run_stopped'; message: string };

/**
 * Decides whether an event may be written on a stopped run, for the user too. A stop is final,
 * and a stopped run makes no more output:
 *
 * - `run.resume` would show a run as active that delivers nothing more;
 * - `gate.open` would show a gate that waits (the projection closes the open gates at
 *   `run.stop`);
 * - a take (`asset.add` with a slot), a delivered file (`asset.add` with `deliver`), a version
 *   and an upload are output. A plain `asset.add` (a source) ships nowhere, so it stays allowed;
 * - `work.start` by hand is work on new output. A tool that may run (`checkStoppedTool`) still
 *   records its work;
 * - `run.end` means the work is done and delivered, and an ended run reads as ended, not
 *   stopped, in the wrap and the library. The stop already closes the run (its wrap report is
 *   written at the stop), so the end is refused rather than allowed to hide the user's stop.
 *
 * Each refusal names a new run as the next step. `state` is the run state before the event.
 */
export function checkStoppedRun(state: RunState, event: EventInput): StoppedDecision {
  if (!state.stopped) return { ok: true };
  const step = stoppedStep(event);
  return step === null ? { ok: true } : stoppedRefusal(event.run, step);
}

/**
 * Decides whether a tool may run on a stopped run: only a tool that informs
 * (`INFORMING_TOOLS`) and makes no take (`slot`) may, as while a gate waits; every other tool
 * makes output. The runtime asks before the tool starts and again before its first write.
 */
export function checkStoppedTool(
  state: RunState,
  run: string,
  tool: { id: string },
  slot: string | undefined,
): StoppedDecision {
  if (!state.stopped) return { ok: true };
  if (slot === undefined && INFORMING_TOOLS.has(tool.id)) return { ok: true };
  return stoppedRefusal(run, `it makes no more output (${tool.id} cannot run)`);
}

// The step a stopped run refuses, in the refusal's words, or null when the event may go.
function stoppedStep(event: EventInput): string | null {
  switch (event.type) {
    case 'run.resume':
      return 'it cannot be resumed';
    case 'gate.open':
      return 'no gate opens on it';
    case 'run.end':
      return 'it delivers nothing more and does not end (the stop closed it, and its wrap report is written)';
    case 'asset.add':
      if (event.data.deliver !== undefined) return 'it delivers nothing more';
      return event.data.slot === undefined ? null : 'it makes no more takes';
    case 'version.add':
      return 'it makes no more versions';
    case 'upload.start':
      return 'it uploads nothing';
    case 'work.start':
      return event.data.tool === undefined ? 'no new work starts on it' : null;
    default:
      return null;
  }
}

function stoppedRefusal(run: string, step: string): StoppedDecision {
  return {
    ok: false,
    code: 'run_stopped',
    message: `The run ${run} is stopped, and a stop is final: ${step}. To go on with the job, start a new run: mycs run start --title "<title>" --size <size>.`,
  };
}
