import { FileText } from 'lucide-react';
import type { ReactNode } from 'react';
import {
  type AssetRecord,
  type CheckVerdict,
  type WrapFile,
  type WrapReport,
  durationText,
  promiseCountsText,
  promisedText,
  reviewerText,
  usdText,
} from '../../../src/core/pure.js';
import { NOT_IN_SNAPSHOT, inSnapshot } from '../data/mode.js';
import { STAGES } from '../model/run-view.js';
import { mediaUrl } from './model.js';
import { useFileText } from './file-text.js';
import './wrap.css';

const STAGE_NAME = new Map(STAGES.map((entry) => [entry.stage, entry.name]));

/*
 * One number of the summary band: its label, the number, and a short line under it.
 */
function Stat(props: { label: string; value: string; tone?: string; children?: ReactNode }) {
  return (
    <div className="wstat" data-tone={props.tone}>
      <dt className="lbl">{props.label}</dt>
      <dd>
        <span className="wnum num">{props.value}</span>
        {props.children !== undefined && <span className="wsub">{props.children}</span>}
      </dd>
    </div>
  );
}

// The lines of a text file that its tile shows.
const TEXT_TILE_LINES = 8;

/*
 * A delivered text file (a rights log, subtitles) as a page: an icon, the file name and its first
 * lines, so it never reads as an empty video frame.
 */
function TextTile(props: { url: string; name: string }) {
  const text = useFileText(props.url);
  return (
    <div className="wtext" data-testid="text-tile">
      <span className="wtname">
        <FileText size={14} aria-hidden="true" />
        <span className="num">{props.name}</span>
      </span>
      {text === null ? (
        <span className="meta">loading</span>
      ) : (
        <pre>{text.split('\n').slice(0, TEXT_TILE_LINES).join('\n')}</pre>
      )}
    </div>
  );
}

/*
 * A delivered file as media first: its frame on the stage colour (a text file as a page), then
 * what it is, its rights and its checks.
 */
function FileCard({ file, record }: { file: WrapFile; record: AssetRecord | undefined }) {
  const shown = record !== undefined && inSnapshot(record.id);
  const platforms = file.platforms.join(', ');
  let media: ReactNode = (
    <span className="meta">{record === undefined ? 'no file' : NOT_IN_SNAPSHOT}</span>
  );
  if (shown && record.type === 'video') {
    media = (
      <video
        src={`${mediaUrl(record)}#t=0.5`}
        preload="metadata"
        muted
        playsInline
        controls
        aria-label={`${file.deliverable} for ${platforms}`}
      />
    );
  } else if (shown && record.type === 'image') {
    media = <img src={mediaUrl(record)} alt={`${file.deliverable} for ${platforms}`} />;
  } else if (shown && record.type === 'text') {
    media = <TextTile url={mediaUrl(record)} name={file.path.split('/').at(-1) ?? file.path} />;
  } else if (shown) {
    media = <span className="meta">{record.type}</span>;
  }
  const failed = file.checks.fail + file.checks.not_run;
  const superseded = file.superseded_by !== null;
  return (
    <li className="wfile" data-superseded={superseded ? 'true' : undefined}>
      <div className="wposter">{media}</div>
      <div className="wfmeta">
        <span>
          <b>{file.deliverable}</b> <span className="meta">for {platforms}</span>
        </span>
        <span className="path num">{superseded ? <s>{file.path}</s> : file.path}</span>
        <span className="wchips">
          {superseded && (
            <span className="chip" data-tone="warn" data-testid="superseded">
              superseded, not delivered
            </span>
          )}
          <span className="chip">{file.licence ?? 'unknown licence'}</span>
          {file.ai_made && (
            <span className="chip" data-tone="decide">
              AI-made
            </span>
          )}
          <span className="chip num" data-tone={failed > 0 ? 'warn' : 'ok'}>
            {verdicts(file.checks)}
          </span>
        </span>
      </div>
    </li>
  );
}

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

// The count of delivered files, with the superseded ones apart: they are not part of the set.
function filesSummary(files: readonly WrapFile[]): string {
  const superseded = files.filter((file) => file.superseded_by !== null).length;
  const current = files.length - superseded;
  const count = `${current} ${current === 1 ? 'file' : 'files'}`;
  return superseded === 0 ? count : `${count} · ${superseded} superseded`;
}

function verdicts(counts: Record<CheckVerdict, number>): string {
  return `${counts.pass} pass · ${counts.fail} fail · ${counts.not_run} not run`;
}

// ` (n information only)` after a count, as the wrap file writes it, or nothing when none of it is.
function informationOnly(count: number): string {
  return count === 0 ? '' : ` (${count} information only)`;
}

// The failed and not-run checks of the run, each with the part that blocks nothing.
function openChecks(checks: WrapReport['checks']): string {
  return `${checks.fail} fail${informationOnly(checks.information_only.fail)} · ${checks.not_run} not run${informationOnly(checks.information_only.not_run)}`;
}

// The tone of the checks number: only the checks that block count.
function checksTone(checks: WrapReport['checks']): string {
  if (checks.fail > checks.information_only.fail) return 'risk';
  return checks.not_run > checks.information_only.not_run ? 'warn' : 'ok';
}

/**
 * The wrap report of a run (W7) in document mode: promised against made, checks and review
 * rounds, spend per provider, time per stage, tools with their devices and encoders, rights, the
 * delivered files, and the lessons written and proposed. It is drawn from the same report as the
 * file `wrap/<run>.md`. A band of the key numbers leads, then the delivered files as media.
 */
export function WrapView({
  report,
  assets,
}: {
  report: WrapReport;
  assets: readonly AssetRecord[];
}) {
  const { promise, checks, review, spend, rights, lessons } = report;
  const records = new Map(assets.map((record) => [record.id, record]));
  const longest = Math.max(0, ...report.stages.map((entry) => entry.seconds ?? 0));
  return (
    <div className="wrap" data-testid="wrap">
      <dl className="wsum" aria-label="The run in numbers">
        <Stat
          label="Finished"
          value={promise.planned ? `${promise.finished} of ${promise.items.length}` : '—'}
          tone={promise.missing > 0 ? 'warn' : 'ok'}
        >
          {promise.planned ? `${promise.delivered} exported for a platform` : 'no approved plan'}
        </Stat>
        <Stat label="Checks" value={`${checks.pass} pass`} tone={checksTone(checks)}>
          {openChecks(checks)}
        </Stat>
        <Stat label="Review" value={`${review.rounds} ${review.rounds === 1 ? 'round' : 'rounds'}`}>
          {review.notes} {review.notes === 1 ? 'note' : 'notes'}
          {review.reviewer.rounds > 0 &&
            ` · reviewer ${review.reviewer.rounds} ${review.reviewer.rounds === 1 ? 'round' : 'rounds'}, ${review.reviewer.findings} ${review.reviewer.findings === 1 ? 'finding' : 'findings'}`}
        </Stat>
        <Stat label="Spend" value={spend === null ? '—' : usdText(spend.settled_usd)}>
          {spend === null
            ? 'not in this snapshot'
            : spend.budget_usd === null
              ? 'no budget'
              : `of ${usdText(spend.budget_usd)}`}
        </Stat>
        <Stat label="Time" value={report.seconds === null ? '—' : durationText(report.seconds)}>
          {report.seconds === null
            ? report.state
            : `${report.stages.length} ${report.stages.length === 1 ? 'stage' : 'stages'}`}
        </Stat>
      </dl>
      <Part title="Files delivered" testId="wrap-files" summary={filesSummary(report.delivered)}>
        {report.delivered.length > 0 && (
          <ul className="wfiles">
            {report.delivered.map((file) => (
              <FileCard key={file.path} file={file} record={records.get(file.asset)} />
            ))}
          </ul>
        )}
      </Part>
      <Part
        title="Promised and made"
        testId="wrap-promise"
        summary={promise.planned ? promiseCountsText(promise) : 'no approved plan'}
      >
        {promise.locked !== null && (
          <p className="meta pad">
            Promise: {promise.locked.provider}/{promise.locked.model}, {promise.locked.length_s} s,{' '}
            {promise.locked.format}, {promise.locked.motion}
            {promise.swaps > 0 && ` · ${promise.swaps} ${promise.swaps === 1 ? 'swap' : 'swaps'}`}
          </p>
        )}
        {promise.items.length > 0 && (
          <table className="dtable">
            <thead>
              <tr>
                <th>Deliverable</th>
                <th>Promised</th>
                <th>Made</th>
              </tr>
            </thead>
            <tbody>
              {promise.items.map((item) => (
                <tr key={item.deliverable}>
                  <td>
                    {item.title}{' '}
                    <span className="meta">
                      {item.platforms.length === 0 ? 'any platform' : item.platforms.join(', ')}
                    </span>
                  </td>
                  <td className="num">{promisedText(item)}</td>
                  <td>
                    {item.files.map((file) => (
                      <span key={file.path}>
                        <span className="chip" data-tone="ok">
                          {file.delivered_s === null ? 'delivered' : `${file.delivered_s} s`}
                        </span>
                        <span className="path num">{file.path}</span>
                        {item.files.length > 1 && file.platforms.length > 0 && (
                          <span className="meta"> for {file.platforms.join(', ')}</span>
                        )}
                      </span>
                    ))}
                    {item.state === 'finished' && (
                      <>
                        <span className="chip" data-tone="ok">
                          {item.finished_s === null ? 'finished' : `${item.finished_s} s`}
                        </span>
                        <span className="meta">v{item.version}, not exported for a platform</span>
                      </>
                    )}
                    {item.state === 'delivered' && item.not_exported.length > 0 && (
                      <span className="meta">not exported for {item.not_exported.join(', ')}</span>
                    )}
                    {item.state === 'missing' && (
                      <span className="chip" data-tone="risk">
                        missing
                      </span>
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
        summary={`${checks.pass} pass · ${openChecks(checks)} · ${review.rounds} ${review.rounds === 1 ? 'round' : 'rounds'}`}
      >
        <p className="pad wrapline">
          {review.reviewer.rounds > 0 && `${reviewerText(review.reviewer)}. `}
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
          <ol className="stagebar pad">
            {report.stages.map((entry, index) => (
              <li key={`${entry.stage}-${index}`}>
                <span className="wstage">
                  <span className="num">{entry.stage}</span> {STAGE_NAME.get(entry.stage)}
                </span>
                <span className="wbar" aria-hidden="true">
                  <span
                    style={{
                      width:
                        entry.seconds === null || longest === 0
                          ? '0%'
                          : `${Math.max(1, (entry.seconds / longest) * 100)}%`,
                    }}
                  />
                </span>
                <span className="wtime num">
                  {entry.seconds === null ? 'open' : durationText(entry.seconds)}
                </span>
              </li>
            ))}
          </ol>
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
        summary={`${rights.files} ${rights.files === 1 ? 'file' : 'files'} · ${rights.ai_made} AI-made`}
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
