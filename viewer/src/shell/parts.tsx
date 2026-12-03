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
          {value.length > LONG_VALUE ? (
            // A long value (a nested setting as JSON) opens on request, so it never floods the pane.
            <dd className="long">
              <details>
                <summary className="mono">{value.slice(0, 40)}…</summary>
                <pre>{value}</pre>
              </details>
            </dd>
          ) : (
            <dd className={isData(value) ? 'mono' : undefined} title={value}>
              {value}
            </dd>
          )}
        </Fragment>
      ))}
    </dl>
  );
}

/** A row value longer than this many characters is folded behind its first 40. */
const LONG_VALUE = 120;

/*
 * A value that is data (an id, a tool name, a size, a number, a path) rather than words: it shows
 * in the mono face. Words and sentences stay in the text face.
 */
function isData(value: string): boolean {
  return !value.includes(' ') && /[\d_./×:]/.test(value);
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
 * The checks of one asset as one line: quiet while every check passes, loud when one fails, and
 * the full list of verdicts one click away. A check that did not run is never counted as a pass.
 */
export function CheckSummary({ checks }: { checks: readonly CheckResult[] }) {
  if (checks.length === 0) return null;
  const failed = checks.filter((check) => check.verdict === 'fail');
  const notRun = checks.filter((check) => check.verdict === 'not_run');
  const tone = failed.length > 0 ? 'risk' : notRun.length > 0 ? 'warn' : 'ok';
  let text = `${checks.length} ${checks.length === 1 ? 'check passes' : 'checks pass'}`;
  if (failed.length > 0) {
    text = failed.length === 1 ? `${failed[0]!.name} failed` : `${failed.length} checks failed`;
  } else if (notRun.length > 0) {
    text = notRun.length === 1 ? `${notRun[0]!.name} did not run` : `${notRun.length} did not run`;
  }
  const rest = checks.length - failed.length - notRun.length;
  return (
    <details className="cks-sum" data-tone={tone}>
      <summary title="Show every check">
        <i className="dot" aria-hidden="true" />
        <span className="cks-text">{text}</span>
        {(failed.length > 0 || notRun.length > 0) && rest > 0 && (
          <span className="cks-rest num">+{rest} pass</span>
        )}
      </summary>
      <div className="cks">
        {checks.map((check) => (
          <VerdictChip key={check.id} check={check} named />
        ))}
      </div>
    </details>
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
