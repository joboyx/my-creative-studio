import type { RunState, SpendCall } from './run-state.js';

/**
 * Rounds a dollar sum to a millionth, so 1.2 + 3.6 shows as 4.8 and 4.8 + 1.2 + 14 compares as
 * 20, not as 4.800000000000001 or 20.000000000000004.
 */
export function roundUsd(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

/**
 * Formats dollars for a message, for example `$4.80`. An amount that is not whole cents keeps
 * its precision, so a paid call never reads as `$0.00`: `$0.006`, `$0.00084` (two significant
 * digits under a cent), `$0.5456` (up to four decimals from a cent up).
 */
export function usdText(value: number): string {
  const cents = value * 100;
  if (Math.abs(cents - Math.round(cents)) < 1e-6) return `$${value.toFixed(2)}`;
  const shown = Math.abs(value) < 0.01 ? value.toPrecision(2) : value.toFixed(4);
  return `$${Number(shown)}`;
}

/**
 * Sums paid calls: the settled total, and the reserved total of the calls still reserved.
 */
export function sumSpend(calls: Iterable<SpendCall>): { settledUsd: number; reservedUsd: number } {
  let settled = 0;
  let reserved = 0;
  for (const call of calls) {
    settled += call.settledUsd ?? 0;
    if (call.state === 'reserved') reserved += call.reservedUsd;
  }
  return { settledUsd: roundUsd(settled), reservedUsd: roundUsd(reserved) };
}

/**
 * Returns the money the run has spent or holds for open calls: settled plus reserved.
 */
export function committedUsd(state: RunState): number {
  return roundUsd(state.spend.settledUsd + state.spend.reservedUsd);
}

/**
 * Returns the settled plus reserved money of the calls to one provider.
 */
export function committedForProvider(state: RunState, provider: string): number {
  const calls = Object.values(state.spend.byCall).filter((call) => call.provider === provider);
  const { settledUsd, reservedUsd } = sumSpend(calls);
  return roundUsd(settledUsd + reservedUsd);
}
