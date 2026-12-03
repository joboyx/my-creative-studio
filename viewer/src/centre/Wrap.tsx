import type { ReactNode } from 'react';
import {
  type CheckVerdict,
  type WrapReport,
  durationText,
  usdText,
} from '../../../src/core/pure.js';
import './wrap.css';

/*
 * One block of the wrap report: a heading with its summary, then its body.
 */
function Part(props: { title: string; summary: string; testId: string; children?: ReactNode }) {
  return (
    <section className="block wrapb" data-testid={props.testId}>
      <div className="bh">
        {props.title} <span>{props.summary}</span>
      </div>
      {props.children}
    </section>
  );
}

function verdicts(counts: Record<CheckVerdict, number>): string {
  return `${counts.pass} pass · ${counts.fail} fail · ${counts.not_run} not run`;
}

/**
 * The wrap report of a run (W7) in document mode: promised against delivered, checks and review
 * rounds, spend per provider, time per stage, tools with their devices and encoders, rights, the
 * delivered files, and the lessons written and proposed. It is drawn from the same report as the
 * file `wrap/<run>.md`.
 */
export function WrapView({ report }: { report: WrapReport }) {
  const { promise, checks, review, spend, rights, lessons } = report;
  return (
    <div className="wrap" data-testid="wrap">
      <Part
        title="Promised and delivered"
        testId="wrap-promise"
        summary={
          promise.planned
            ? `${promise.delivered} delivered · ${promise.missing} missing`
            : 'no approved plan'
        }
      >
        {promise.locked !== null && (
          <p className="meta pad">
            Promise: {promise.locked.provider}/{promise.locked.model}, {promise.locked.length_s} s,{' '}
            {promise.locked.format}, {promise.locked.motion}
            {promise.swaps > 0 && ` · ${promise.swaps} swaps`}
          </p>
        )}
        {promise.items.length > 0 && (
          <table className="dtable">
            <thead>
              <tr>
                <th>Deliverable</th>
                <th>Promised</th>
                <th>Delivered</th>
              </tr>
            </thead>
            <tbody>
              {promise.items.map((item) => (
                <tr key={`${item.deliverable}-${item.platform ?? 'any'}`}>
                  <td>
                    {item.title} <span className="meta">{item.platform ?? 'any platform'}</span>
                  </td>
                  <td className="num">{item.promised_s} s</td>
                  <td>
                    {item.delivered === null ? (
                      <span className="chip" data-tone="risk">
                        missing
                      </span>
                    ) : (
                      <>
                        <span className="chip" data-tone="ok">
                          {item.delivered_s === null ? 'delivered' : `${item.delivered_s} s`}
                        </span>
                        <span className="path num">{item.delivered}</span>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Part>
      <Part
        title="Checks and review"
        testId="wrap-checks"
        summary={`${verdicts(checks)} · ${review.rounds} ${review.rounds === 1 ? 'round' : 'rounds'}`}
      >
        <p className="pad wrapline">
          {checks.fixed} fixed after a failure
          {checks.accepted_not_run && ' · you accepted the checks that did not run'}. Notes:{' '}
          {review.notes} ({review.answered} answered, {review.addressed} addressed in a later
          version).
          {Object.keys(review.versions).length > 0 &&
            ` Versions: ${Object.entries(review.versions)
              .map(([deliverable, count]) => `${deliverable} ${count}`)
              .join(', ')}.`}
        </p>
      </Part>
      <Part
        title="Spend"
        testId="wrap-spend"
        summary={
          spend === null
            ? 'not in this snapshot'
            : `settled ${usdText(spend.settled_usd)} · reserved ${usdText(spend.reserved_usd)}${spend.budget_usd === null ? '' : ` · budget ${usdText(spend.budget_usd)}`}`
        }
      >
        {spend !== null && spend.providers.length > 0 && (
          <table className="dtable">
            <thead>
              <tr>
                <th>Provider</th>
                <th>Calls</th>
                <th>Reserved</th>
                <th>Settled</th>
              </tr>
            </thead>
            <tbody>
              {spend.providers.map((entry) => (
                <tr key={entry.provider}>
                  <td>{entry.provider}</td>
                  <td className="num">
                    {entry.calls}
                    {entry.released > 0 && (
                      <span className="meta"> · {entry.released} released</span>
                    )}
                  </td>
                  <td className="num">{usdText(entry.reserved_usd)}</td>
                  <td className="num">{usdText(entry.settled_usd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Part>
      <Part
        title="Time per stage"
        testId="wrap-stages"
        summary={report.seconds === null ? report.state : `${durationText(report.seconds)} in all`}
      >
        {report.stages.length > 0 && (
          <div className="stagebar pad" role="list">
            {report.stages.map((entry, index) => (
              <span role="listitem" key={`${entry.stage}-${index}`} className="chip num">
                {entry.stage} {entry.seconds === null ? 'open' : durationText(entry.seconds)}
              </span>
            ))}
          </div>
        )}
      </Part>
      <Part
        title="Tools, devices and encoders"
        testId="wrap-tools"
        summary={`${report.tools.length} ${report.tools.length === 1 ? 'tool' : 'tools'}`}
      >
        {report.tools.length > 0 && (
          <table className="dtable">
            <tbody>
              {report.tools.map((tool) => {
                const ran = [...tool.encoders, ...tool.devices, ...tool.backends, ...tool.models];
                return (
                  <tr key={tool.tool}>
                    <td>
                      {tool.tool} <span className="meta num">×{tool.assets}</span>
                    </td>
                    <td>
                      {ran.length === 0 ? (
                        <span className="meta">—</span>
                      ) : (
                        ran.map((name) => (
                          <span key={name} className="chip" data-tone="info">
                            {name}
                          </span>
                        ))
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Part>
      <Part
        title="Rights"
        testId="wrap-rights"
        summary={`${rights.files} files · ${rights.ai_made} AI-made`}
      >
        <p className="pad wrapline">
          Licences:{' '}
          {rights.licences.length === 0
            ? 'none'
            : rights.licences.map((entry) => `${entry.licence} (${entry.files})`).join(', ')}
          {rights.sources.length > 0 && ` · Sources: ${rights.sources.join(', ')}`}
          {rights.people.length > 0 && ` · People: ${rights.people.join(', ')}`}
        </p>
      </Part>
      <Part
        title="Files delivered"
        testId="wrap-files"
        summary={`${report.delivered.length} ${report.delivered.length === 1 ? 'file' : 'files'}`}
      >
        {report.delivered.length > 0 && (
          <table className="dtable">
            <tbody>
              {report.delivered.map((file) => (
                <tr key={file.path}>
                  <td>
                    {file.deliverable} <span className="meta">for {file.platform}</span>
                    <span className="path num">{file.path}</span>
                  </td>
                  <td>
                    <span className="chip">{file.licence ?? 'unknown licence'}</span>
                    {file.ai_made && (
                      <span className="chip" data-tone="decide">
                        AI-made
                      </span>
                    )}
                    <span className="meta num"> {verdicts(file.checks)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Part>
      <Part
        title="Lessons"
        testId="wrap-lessons"
        summary={`${lessons.recorded.length} written · ${lessons.proposed.length} proposed`}
      >
        {lessons.recorded.length + lessons.proposed.length > 0 && (
          <ul className="lessons pad">
            {lessons.recorded.map((lesson) => (
              <li key={lesson.lesson} data-testid={`lesson-${lesson.lesson}`}>
                <span className="chip" data-tone="ok">
                  {lesson.promoted || lesson.layer === 'home' ? 'studio home' : 'this project'}
                </span>{' '}
                {lesson.text} <span className="meta">{lesson.note}</span>
              </li>
            ))}
            {lessons.proposed.map((lesson) => {
              const id = lesson.from.kind === 'note' ? lesson.from.note : lesson.from.check;
              return (
                <li key={id}>
                  <span className="chip" data-tone="warn">
                    proposed
                  </span>{' '}
                  {lesson.about}
                </li>
              );
            })}
          </ul>
        )}
      </Part>
    </div>
  );
}
