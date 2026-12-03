import { Fragment } from 'react';
import type { CheckResult, CheckVerdict } from '../../../src/core/pure.js';
import type { Tone } from '../model/run-view.js';

const VERDICT_TONE: Record<CheckVerdict, Tone> = { pass: 'ok', fail: 'risk', not_run: 'warn' };

/**
 * Term and value rows.
 */
export function Rows({ rows }: { rows: readonly (readonly [string, string])[] }) {
  return (
    <dl className="kv">
      {rows.map(([term, value]) => (
        <Fragment key={term}>
          <dt>{term}</dt>
          <dd>{value}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

/**
 * The detail of a gate, one line per item (`detailLines`). Nothing when the gate has none.
 */
export function DetailLines({ lines }: { lines: readonly string[] }) {
  if (lines.length === 0) return null;
  return (
    <ul className="glines" data-testid="gate-detail">
      {lines.map((line, index) => (
        <li key={index}>{line}</li>
      ))}
    </ul>
  );
}

/**
 * The verdict of a check as a chip: pass, fail or not run (never shown as a pass). With `named`,
 * the chip starts with the check name.
 */
export function VerdictChip({ check, named }: { check: CheckResult; named?: boolean }) {
  const verdict = check.verdict === 'not_run' ? 'not run' : check.verdict;
  return (
    <span className="chip" data-tone={VERDICT_TONE[check.verdict]} title={check.evidence}>
      {named === true ? `${check.name} · ${verdict}` : verdict}
    </span>
  );
}
