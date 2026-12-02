import { Fragment } from 'react';
import { type CheckResult, type Stage, deliveryBlockers } from '../../../src/core/pure.js';
import {
  STAGES,
  type StageMark,
  authorName,
  clockText,
  defaultMode,
  stageMarks,
  stageOfGate,
  statusText,
} from '../model/run-view.js';
import type { CentreProps } from '../shell/centre-slot.js';
import { VerdictChip } from '../shell/parts.js';
import { Block } from './blocks.js';
import {
  type Take,
  boardColumns,
  checkSubject,
  deliveredRows,
  deliveryRows,
  docItems,
  mediaUrl,
} from './model.js';

const NOT_REACHED: Record<Stage, string> = {
  W0: 'The brief shows here when the agent writes it.',
  W1: 'Concepts come after the brief is signed off.',
  W2: 'The plan (a storyboard or a clips plan) comes after a concept is picked.',
  W3: 'Production starts when the plan is signed off.',
  W4: 'Post starts after production: the cut, captions and sound.',
  W5: 'Review rounds start when there is a version to review.',
  W6: 'Delivery lists each deliverable with its checks and what blocks it.',
  W7: 'The wrap comes after delivery.',
};

const STATUS_TONE = { draft: 'neutral', picked: 'ok', rejected: 'risk' } as const;

function Empty({ title, text }: { title: string; text: string }) {
  return (
    <div className="empty" data-testid="centre-empty">
      <span className="ico" aria-hidden="true" />
      <b>{title}</b>
      <span>{text}</span>
    </div>
  );
}

function emptyTitle(mark: StageMark): string {
  if (mark.status === 'todo') return 'Not reached yet';
  return mark.status === 'skipped' ? 'Skipped' : 'Nothing here yet';
}

/*
 * The gate of the stage where it sits in the document: open (answered in the gate bar) or
 * signed off. Nothing while the stage has not reached its gate.
 */
function InlineGate({ props, mark }: { props: CentreProps; mark: StageMark }) {
  const open = props.state.openGates.find((gate) => stageOfGate(gate) === props.stage);
  if (open !== undefined) {
    return (
      <div className="gate" data-testid="inline-gate">
        <div className="h">
          <span className="lbl">Gate · {open.gate}</span>
          <span className="chip" data-tone="decide">
            needs you
          </span>
        </div>
        <div className="q">
          <b>{open.title}</b> {open.detail}
        </div>
        <span className="meta">
          asked {clockText(open.at)} · answer in the gate bar above
          {props.replaying ? '' : ' (A)'}
        </span>
      </div>
    );
  }
  if (mark.status !== 'signed' || mark.gate === null) return null;
  return (
    <div className="gate done" data-testid="inline-gate">
      <div className="h">
        <span className="lbl">Gate · {mark.gate}</span>
        <span className="chip" data-tone="ok">
          {mark.signedAt === null ? 'passed' : `approved ${clockText(mark.signedAt)}`}
        </span>
      </div>
      <span className="meta">
        {mark.signedBy === null ? statusText(mark) : `by ${authorName(mark.signedBy)}`}
      </span>
    </div>
  );
}

function Blocks({ checks }: { checks: readonly CheckResult[] }) {
  return <>{checks.length === 0 ? 'none' : checks.map((check) => check.name).join(', ')}</>;
}

function DeliveryTable({ props }: { props: CentreProps }) {
  const rows = deliveryRows(props.state);
  const delivered = deliveredRows(props.state, props.assets);
  const blockers = deliveryBlockers(props.state);
  return (
    <section className="block" data-testid="delivery">
      <div className="bh">
        Delivery <span>{blockers.length === 0 ? 'nothing blocks delivery' : 'blocked'}</span>
      </div>
      {rows.length === 0 ? (
        <p className="meta pad">No deliverable has a version yet.</p>
      ) : (
        <table className="dtable" data-testid="versions">
          <thead>
            <tr>
              <th>Deliverable</th>
              <th>Checks</th>
              <th>Blocks</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.deliverable}>
                <td>
                  {row.deliverable} <span className="meta">v{row.version}</span>
                </td>
                <td>
                  {row.checks.length === 0 ? (
                    <span className="meta">no checks</span>
                  ) : (
                    row.checks.map((check) => <VerdictChip key={check.id} check={check} named />)
                  )}
                </td>
                <td>
                  <Blocks checks={row.blockers} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="bh dsub">Delivered files</div>
      {delivered.length === 0 ? (
        <p className="meta pad">Nothing is delivered to a platform yet.</p>
      ) : (
        <table className="dtable" data-testid="delivered">
          <thead>
            <tr>
              <th>File</th>
              <th>Checks</th>
              <th>Blocks</th>
            </tr>
          </thead>
          <tbody>
            {delivered.map((row) => (
              <tr key={row.path}>
                <td>
                  {row.deliverable} <span className="meta">for {row.platform}</span>
                  {/* A narrow column wraps the path after a slash, never inside a name. */}
                  <span className="path num">
                    {row.path.split('/').map((part, index, parts) => (
                      <Fragment key={index}>
                        <span>{index < parts.length - 1 ? `${part}/` : part}</span>
                        {index < parts.length - 1 && <wbr />}
                      </Fragment>
                    ))}
                  </span>
                </td>
                <td>
                  {row.checks.map((check) => (
                    <VerdictChip key={check.id} check={check} named />
                  ))}
                </td>
                <td>
                  <Blocks checks={row.blockers} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {blockers.length > 0 && (
        <p className="meta pad" data-testid="blockers">
          Blocks delivery:{' '}
          {blockers
            .map(
              (check) =>
                `${check.name} on ${checkSubject(props.state, check)} (${check.verdict.replace('_', ' ')})`,
            )
            .join(', ')}
          . A failed check needs a fix and a new run; a check that did not run can be accepted at
          the final gate.
        </p>
      )}
    </section>
  );
}

function DocumentMode({ props, mark }: { props: CentreProps; mark: StageMark }) {
  const { state, stage, selection } = props;
  const items = docItems(state, props.events, stage);
  const name = STAGES.find((entry) => entry.stage === stage)?.name ?? stage;
  const delivery =
    stage === 'W6' && (mark.status !== 'todo' || Object.keys(state.versions).length > 0);
  if (items.length === 0 && !delivery && mark.status !== 'signed' && mark.status !== 'waiting') {
    return (
      <Empty
        title={emptyTitle(mark)}
        text={
          mark.status === 'todo'
            ? NOT_REACHED[stage]
            : 'The agent has not written anything for this stage.'
        }
      />
    );
  }
  return (
    <article className="doc">
      <div className="crumb">
        RUN /{' '}
        <span>
          {state.title ?? state.run} · {name.toLowerCase()}
        </span>
      </div>
      <h3>
        <em>##</em>
        {name}
      </h3>
      {items.map((item) =>
        item.kind === 'say' ? (
          <p className="say" key={item.id}>
            {item.text}
            {item.why !== undefined && <span className="meta"> · {item.why}</span>}
          </p>
        ) : (
          <Block
            key={item.doc.id}
            doc={item.doc}
            state={state}
            assets={props.assets}
            selected={selection?.kind === 'block' && selection.block === item.doc.id}
            onSelect={() => props.select({ kind: 'block', block: item.doc.id })}
          />
        ),
      )}
      {delivery && <DeliveryTable props={props} />}
      <InlineGate props={props} mark={mark} />
    </article>
  );
}

function Tile(props: { take: Take; n: number; on: boolean; safe: boolean; onSelect: () => void }) {
  const { take, on } = props;
  const record = take.record;
  let media = <span className="meta">{record?.type ?? 'loading'}</span>;
  if (record?.type === 'video') {
    media = (
      <video
        src={mediaUrl(record)}
        poster={take.poster === undefined ? undefined : mediaUrl(take.poster)}
        preload="metadata"
        muted
        playsInline
        controls={on}
      />
    );
  } else if (record?.type === 'image') {
    media = <img src={mediaUrl(record)} alt={`Take ${props.n}`} />;
  }
  return (
    <div className={`tk ${take.status}${on ? ' on' : ''}`} data-testid={`take-${take.id}`}>
      <div className="tile" onClick={props.onSelect}>
        {media}
        {props.safe && <span className="safe" aria-hidden="true" />}
      </div>
      <div className="cap">
        <button type="button" aria-pressed={on} onClick={props.onSelect}>
          take {props.n}
        </button>
        <span className="chip" data-tone={STATUS_TONE[take.status]}>
          {take.status}
        </span>
      </div>
      {take.checks.length > 0 && (
        <div className="cks">
          {take.checks.map((check) => (
            <VerdictChip key={check.id} check={check} named />
          ))}
        </div>
      )}
    </div>
  );
}

function MediaMode({ props, mark }: { props: CentreProps; mark: StageMark }) {
  const { stage, selection, layout } = props;
  const columns = boardColumns(props.state, props.events, props.assets, stage);
  if (columns.length === 0) {
    const text =
      defaultMode(stage) === 'document'
        ? 'This stage has no media. Switch to document mode with D.'
        : mark.status === 'todo'
          ? NOT_REACHED[stage]
          : 'Takes show here as the agent adds them, one column per slot.';
    return <Empty title={emptyTitle(mark)} text={text} />;
  }
  const takes = columns.reduce((sum, column) => sum + column.takes.length, 0);
  return (
    <div className="media">
      <div className="mbar">
        <span className="meta num">
          {columns.length} {columns.length === 1 ? 'slot' : 'slots'} · {takes}{' '}
          {takes === 1 ? 'take' : 'takes'}
          {layout !== null && !layout.includes('batch') && ` · drawn as a batch board (${layout})`}
        </span>
        <span className="grow" />
        <button
          type="button"
          className="btn sm"
          aria-pressed={props.safeZones}
          onClick={props.toggleSafeZones}
        >
          Safe zones
        </button>
      </div>
      <div className="board">
        {columns.map((column) => (
          <section className="col" key={column.slot} aria-label={`Slot ${column.slot}`}>
            <span className="lbl">{column.slot}</span>
            {column.takes.map((take, index) => (
              <Tile
                key={take.id}
                take={take}
                n={index + 1}
                on={selection?.kind === 'asset' && selection.asset === take.id}
                safe={props.safeZones}
                onSelect={() => props.select({ kind: 'asset', asset: take.id })}
              />
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}

/**
 * The centre of the workbench: the selected stage as a document (its `say` lines, composed
 * blocks, the delivery table at W6 and the stage gate) or as media (a batch board of takes).
 */
export function Centre(props: CentreProps) {
  const mark = stageMarks(props.state).find((entry) => entry.stage === props.stage)!;
  return props.mode === 'document' ? (
    <DocumentMode props={props} mark={mark} />
  ) : (
    <MediaMode props={props} mark={mark} />
  );
}
