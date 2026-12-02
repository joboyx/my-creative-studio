import { committedUsd, roundUsd, usdText } from './money.js';
import {
  type ProductionStop,
  allowedAnswers,
  deliveryBlockers,
  productionStop,
} from './rules/index.js';
import type { FeedItem, RunState } from './run-state.js';
import type { CheckVerdict, Size, Stage } from './schema/event.js';

/**
 * The number of feed lines `summarize` keeps.
 */
export const LAST_FEED_LINES = 5;

/**
 * A gate that waits for the user, as `mycs status` shows it.
 */
export interface WaitingGate {
  /**
   * The gate name.
   */
  gate: string;
  /**
   * The question the user sees.
   */
  title: string;
  /**
   * The answers the gate accepts (see `allowedAnswers`).
   */
  options: string[];
  /**
   * When the gate opened.
   */
  since: string;
}

/**
 * A check that blocks delivery, as `mycs status` shows it.
 */
export interface DeliveryBlocker {
  /**
   * The check id.
   */
  id: string;
  /**
   * The check name.
   */
  name: string;
  /**
   * The latest verdict: `fail`, or `not_run` with no acceptance after it.
   */
  verdict: CheckVerdict;
  /**
   * The checked asset, when there is one.
   */
  asset?: string;
}

/**
 * What `mycs status --json` prints for a run: what waits, what it cost, and what stops it.
 */
export interface StatusSummary {
  /**
   * The run id.
   */
  run: string;
  /**
   * The run title.
   */
  title: string | null;
  /**
   * The job size.
   */
  size: Size | null;
  /**
   * The current stage.
   */
  stage: Stage | null;
  /**
   * True while the run is paused.
   */
  paused: boolean;
  /**
   * True after the run was stopped.
   */
  stopped: boolean;
  /**
   * True after the run ended.
   */
  ended: boolean;
  /**
   * The gates that wait for an answer, in the order they opened.
   */
  waiting: WaitingGate[];
  /**
   * Spend in US dollars. `left` is the budget minus settled and reserved spend, never below 0;
   * `over_by` is how far settled and reserved spend is over the budget, 0 when within it.
   * `budget`, `left` and `over_by` are null when the run has no budget.
   */
  spend: {
    settled: number;
    reserved: number;
    budget: number | null;
    left: number | null;
    over_by: number | null;
  };
  /**
   * Why production must stop, or null when it can go on.
   */
  stop: ProductionStop | null;
  /**
   * The checks that block delivery.
   */
  delivery_blockers: DeliveryBlocker[];
  /**
   * The number of events and assets of the run, and of checks per latest verdict.
   */
  counts: { events: number; assets: number; checks: Record<CheckVerdict, number> };
  /**
   * The last feed lines, oldest first.
   */
  last: FeedItem[];
}

/**
 * Summarizes a run state for `mycs status`. Returns `{ run: null }` for a state with no events.
 */
export function summarize(state: RunState): StatusSummary | { run: null } {
  if (state.run === null) return { run: null };
  const budget = state.budgetUsd;
  const margin = budget === null ? null : roundUsd(budget - committedUsd(state));
  return {
    run: state.run,
    title: state.title,
    size: state.size,
    stage: state.stage,
    paused: state.paused,
    stopped: state.stopped,
    ended: state.ended,
    waiting: state.openGates.map((open) => ({
      gate: open.gate,
      title: open.title,
      options: allowedAnswers(open),
      since: open.at,
    })),
    spend: {
      settled: state.spend.settledUsd,
      reserved: state.spend.reservedUsd,
      budget,
      left: margin === null ? null : Math.max(0, margin),
      over_by: margin === null ? null : Math.max(0, -margin),
    },
    stop: productionStop(state),
    delivery_blockers: deliveryBlockers(state).map(({ id, name, verdict, asset }) =>
      asset === undefined ? { id, name, verdict } : { id, name, verdict, asset },
    ),
    counts: {
      events: state.lastIndex + 1,
      assets: Object.keys(state.assets).length,
      checks: { ...state.checkCounts },
    },
    last: state.feed.slice(-LAST_FEED_LINES),
  };
}

/**
 * The most lines `statusLines` returns.
 */
export const STATUS_MAX_LINES = 12;

/**
 * Formats a summary as at most `STATUS_MAX_LINES` lines for a person: the waiting gates first,
 * then the run, spend, stops and blockers, then as many recent feed lines as fit.
 */
export function statusLines(summary: StatusSummary): string[] {
  const lines: string[] = [];
  if (summary.waiting.length === 0) lines.push('Nothing waiting.');
  for (const gate of summary.waiting) {
    lines.push(`Waiting: ${gate.gate}: ${gate.title} (since ${gate.since})`);
  }

  const flags = [
    summary.paused ? 'paused' : null,
    summary.stopped ? 'stopped' : null,
    summary.ended ? 'ended' : null,
  ].filter((flag) => flag !== null);
  const head = [
    `Run ${summary.run}`,
    summary.title,
    summary.size,
    summary.stage,
    flags.length === 0 ? null : flags.join(', '),
  ].filter((part) => part !== null);
  lines.push(head.join(' · '));

  const { settled, reserved, budget, left, over_by } = summary.spend;
  const spend = `Spend: ${usdText(settled)} settled, ${usdText(reserved)} reserved`;
  const over = over_by === null || over_by === 0 ? '' : `, over by ${usdText(over_by)}`;
  lines.push(
    budget === null || left === null
      ? `${spend}, no budget`
      : `${spend}, ${usdText(left)} left of ${usdText(budget)}${over}`,
  );

  if (summary.stop !== null) lines.push(`Stop: ${summary.stop.message}`);
  if (summary.delivery_blockers.length > 0) {
    const blockers = summary.delivery_blockers.map((b) => `${b.name} (${b.verdict})`);
    lines.push(`Delivery blocked by: ${blockers.join(', ')}`);
  }
  const { pass, fail, not_run } = summary.counts.checks;
  lines.push(
    `Checks: ${pass} pass, ${fail} fail, ${not_run} not run · ${summary.counts.events} events · ${summary.counts.assets} assets`,
  );

  const room = STATUS_MAX_LINES - lines.length - 1;
  if (room > 0 && summary.last.length > 0) {
    lines.push('Last:');
    for (const item of summary.last.slice(-room)) lines.push(`  ${item.text}`);
  }
  return lines;
}
