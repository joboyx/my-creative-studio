import { type CSSProperties, Fragment, type ReactNode, Suspense, lazy } from 'react';
import type { AssetRecord } from '../../../src/core/pure.js';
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
import { Model3D } from '../review/Model3D.js';
import { ReviewRoom } from '../review/ReviewRoom.js';
import type { CentreProps } from '../shell/centre-slot.js';
import { CheckSummary } from '../shell/parts.js';
import { Block, type ChangedBlock } from './blocks.js';
import { type ApprovalChange, approvalChanges } from './decisions.js';
import { GateDecision } from './GateDecision.js';
import {
  type BoardItem,
  type Column,
  type Take,
  beatsOf,
  boardColumns,
  boardItems,
  checkSubject,
  deliveredRows,
  deliveryRows,
  docItems,
  mediaUrl,
  videoUrl,
} from './model.js';

// The audio views load on first use, so a run with no audio does not download them.
const Waveform = lazy(() => import('./audio.js').then((module) => ({ default: module.Waveform })));
const Stems = lazy(() => import('./audio.js').then((module) => ({ default: module.Stems })));

/*
 * The place of an audio view while its module loads: the same height, so nothing jumps.
 */
const AUDIO_LOADING = <div className="wave" aria-hidden="true" />;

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
 * The open gate that waits at the selected stage, if any.
 */
function openGateHere(props: CentreProps) {
  return props.state.openGates.find((gate) => stageOfGate(gate) === props.stage);
}

/*
 * The blocks changed after the user approved them, by block id (the latest answer wins).
 */
function changedBlocks(changes: readonly ApprovalChange[]): Map<string, ChangedBlock> {
  const byBlock = new Map<string, ChangedBlock>();
  for (const change of changes) {
    for (const block of change.blocks) {
      byBlock.set(block.id, { change: block, gate: change.gate, answeredAt: change.at });
    }
  }
  return byBlock;
}

/*
 * The gate of the stage where it sits in the document: open (what it decides and its answers)
 * or signed off, marked when the agent changed what the user approved. Nothing while the stage
 * has not reached its gate.
 */
function InlineGate(props: {
  centre: CentreProps;
  mark: StageMark;
  changes: readonly ApprovalChange[];
  shown: ReadonlySet<string>;
}) {
  const { centre, mark } = props;
  const open = openGateHere(centre);
  if (open !== undefined) return <GateDecision centre={centre} open={open} shown={props.shown} />;
  if (mark.status !== 'signed' || mark.gate === null) return null;
  const change =
    mark.signedBy === 'user'
      ? props.changes.find((entry) => entry.gate === mark.gate && entry.at === mark.signedAt)
      : undefined;
  const first = change?.blocks[0];
  return (
    <div
      className={change === undefined ? 'gate done' : 'gate done changed'}
      data-testid="inline-gate"
    >
      <div className="h">
        <span className="lbl">Gate · {mark.gate}</span>
        <span className="chip" data-tone="ok">
          {mark.signedAt === null ? 'passed' : `approved ${clockText(mark.signedAt)}`}
        </span>
        {change !== undefined && (
          <span className="chip" data-tone="warn">
            changed after you approved
          </span>
        )}
      </div>
      <span className="meta">
        {mark.signedBy === null ? statusText(mark) : `by ${authorName(mark.signedBy)}`}
      </span>
      {change !== undefined && first !== undefined && (
        <p className="meta">
          The agent changed {change.blocks.map((block) => block.title).join(', ')} after your
          answer.{' '}
          <button
            type="button"
            className="btn sm"
            onClick={() =>
              [...document.querySelectorAll('[data-testid^="block-"]')]
                .find((node) => node.getAttribute('data-testid') === `block-${first.id}`)
                ?.scrollIntoView({ block: 'start' })
            }
          >
            Show changes
          </button>
        </p>
      )}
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
                    <CheckSummary checks={row.checks} />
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
                  <CheckSummary checks={row.checks} />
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
  const changes = approvalChanges(props.events);
  const changed = changedBlocks(changes);
  const shown = new Set(items.flatMap((item) => (item.kind === 'block' ? [item.doc.id] : [])));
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
      <h3>{name}</h3>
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
            changed={changed.get(item.doc.id)}
          />
        ),
      )}
      {delivery && <DeliveryTable props={props} />}
      <InlineGate centre={props} mark={mark} changes={changes} shown={shown} />
    </article>
  );
}

/*
 * The waveform of an audio take, or, for a beats take, of the audio it was made from with its
 * beats as ticks; null for any other take.
 */
function audioMedia(take: Take, assets: readonly AssetRecord[], compact = false) {
  const record = take.record;
  if (record === undefined) return null;
  let audio: AssetRecord | undefined;
  let beats: AssetRecord | undefined;
  if (record.type === 'audio') {
    audio = record;
    beats = beatsOf(record.id, assets);
  } else if (record.made.tool === 'audio.beats') {
    audio = assets.find((asset) => asset.id === record.parents[0] && asset.type !== 'text');
    beats = record;
  }
  if (audio === undefined) return null;
  return (
    <Suspense fallback={AUDIO_LOADING}>
      <Waveform
        src={mediaUrl(audio)}
        label={`take ${take.id}`}
        beatsSrc={beats === undefined ? undefined : mediaUrl(beats)}
        compact={compact}
      />
    </Suspense>
  );
}

function Tile(props: {
  take: Take;
  n: number;
  on: boolean;
  safe: boolean;
  assets: readonly AssetRecord[];
  onSelect: () => void;
}) {
  const { take, on } = props;
  const record = take.record;
  let media = <span className="meta">{record?.type ?? 'loading'}</span>;
  const sound = audioMedia(take, props.assets, true);
  if (sound !== null) {
    return (
      <div className={`tk ${take.status}${on ? ' on' : ''}`} data-testid={`take-${take.id}`}>
        <div className="tile sound" onClick={props.onSelect}>
          {sound}
        </div>
        <TileFoot take={take} n={props.n} on={on} onSelect={props.onSelect} />
      </div>
    );
  }
  if (record?.type === 'video') {
    // A frame of the take: it plays on the stage above the filmstrip.
    media = <video src={videoUrl(record, take.durationS)} preload="metadata" muted playsInline />;
  } else if (record?.type === 'image') {
    media = <img src={mediaUrl(record)} alt={`Take ${props.n}`} />;
  } else if (record?.type === 'model3d') {
    media = (
      <Model3D src={mediaUrl(record)} alt={`Take ${props.n}, 3D model`} interactive={false} />
    );
  }
  // An image tile takes the aspect of its picture, on a checkerboard that shows transparency.
  const image = record?.type === 'image';
  const picture = take.picture;
  return (
    <div className={`tk ${take.status}${on ? ' on' : ''}`} data-testid={`take-${take.id}`}>
      <div
        className={image ? 'tile img' : 'tile'}
        style={
          image && picture !== null
            ? { aspectRatio: `${picture.width} / ${picture.height}` }
            : undefined
        }
        onClick={props.onSelect}
      >
        {media}
        {props.safe && !image && <span className="safe" aria-hidden="true" />}
      </div>
      <TileFoot take={take} n={props.n} on={on} onSelect={props.onSelect} />
    </div>
  );
}

/*
 * The caption of a take (its number and status) and its check chips.
 */
function TileFoot(props: {
  take: Take;
  n: number;
  on: boolean;
  label?: string;
  onSelect: () => void;
}) {
  const { take } = props;
  return (
    <>
      <div className="cap">
        <button type="button" aria-pressed={props.on} onClick={props.onSelect}>
          {props.label ?? `take ${props.n}`}
        </button>
        <span className="chip" data-tone={STATUS_TONE[take.status]}>
          {take.status}
        </span>
      </div>
      <CheckSummary checks={take.checks} />
    </>
  );
}

/*
 * The take on stage: the selected take (else the first picked one, else the first that is not
 * rejected) at the size of the stage, playing with controls, with its name, status and checks,
 * and the board's toolbar at the end of that line.
 */
function Spotlight(props: {
  take: Take;
  slot: string;
  n: number;
  safe: boolean;
  assets: readonly AssetRecord[];
  toolbar: ReactNode;
}) {
  const { take } = props;
  const record = take.record;
  const sound = audioMedia(take, props.assets);
  const picture = take.picture;
  let media = <span className="meta">{record?.type ?? 'Loading the file…'}</span>;
  if (sound !== null) {
    media = sound;
  } else if (record?.type === 'video') {
    media = (
      <video
        key={take.id}
        src={videoUrl(record, take.durationS)}
        preload="metadata"
        playsInline
        controls
      />
    );
  } else if (record?.type === 'image') {
    media = <img key={take.id} src={mediaUrl(record)} alt={`${props.slot}, take ${props.n}`} />;
  } else if (record?.type === 'model3d') {
    media = (
      <Model3D
        key={take.id}
        src={mediaUrl(record)}
        alt={`${props.slot}, take ${props.n}, 3D model`}
        interactive
      />
    );
  }
  const kind = sound !== null ? 'sound' : (record?.type ?? 'none');
  return (
    <section className={`spot ${kind}`} aria-label="On stage" data-testid="spotlight">
      <div className="spot-media">
        <div
          className="spot-frame"
          key={take.id}
          // The frame's aspect, as a number the stylesheet fits into the stage both ways.
          style={
            picture !== null && (kind === 'image' || kind === 'video')
              ? ({ '--ar': String(picture.width / picture.height) } as CSSProperties)
              : undefined
          }
        >
          {media}
          {props.safe && kind === 'video' && <span className="safe" aria-hidden="true" />}
        </div>
      </div>
      <div className="spot-cap">
        <b>{props.slot}</b>
        <span className="mono">take {props.n}</span>
        <span className="chip" data-tone={STATUS_TONE[take.status]}>
          {take.status}
        </span>
        <CheckSummary checks={take.checks} />
        <span className="grow" />
        {props.toolbar}
      </div>
    </section>
  );
}

/*
 * The take the stage shows: the selected one when it is on the board, else the first picked,
 * else the first that is not rejected, else the first.
 */
function stagedTake(
  columns: readonly Column[],
  selected: string | null,
): { take: Take; slot: string; n: number } | null {
  const all = columns.flatMap((column) =>
    column.takes.map((take, index) => ({ take, slot: column.slot, n: index + 1 })),
  );
  return (
    all.find((entry) => entry.take.id === selected) ??
    all.find((entry) => entry.take.status === 'picked') ??
    all.find((entry) => entry.take.status !== 'rejected') ??
    all[0] ??
    null
  );
}

/*
 * The stems of one source as one tile: the stems with play-all, mute and solo, then each stem's
 * caption and checks, so each stays selectable as its own take.
 */
function StemsTile(props: {
  item: Extract<BoardItem, { kind: 'stems' }>;
  selected: string | null;
  onSelect: (asset: string) => void;
}) {
  const { stems } = props.item;
  const on = stems.some((stem) => stem.take.id === props.selected);
  return (
    <div className={`tk stemset${on ? ' on' : ''}`} data-testid={`stems-${props.item.source}`}>
      <div className="tile sound">
        <Suspense fallback={AUDIO_LOADING}>
          <Stems
            stems={stems.flatMap((stem) =>
              stem.take.record === undefined
                ? []
                : [{ id: stem.take.id, stem: stem.stem, src: mediaUrl(stem.take.record) }],
            )}
          />
        </Suspense>
      </div>
      {stems.map((stem) => (
        <TileFoot
          key={stem.take.id}
          take={stem.take}
          n={stem.n}
          on={stem.take.id === props.selected}
          label={`take ${stem.n} · ${stem.stem}`}
          onSelect={() => props.onSelect(stem.take.id)}
        />
      ))}
    </div>
  );
}

/*
 * A column of landscape images (wider than 6:5) takes two board tracks, so a 16:9 thumbnail is
 * not drawn at half the height of its neighbours.
 */
function isWide(column: Column): boolean {
  const picture = column.takes[0]?.picture;
  return (
    column.takes[0]?.record?.type === 'image' &&
    picture != null &&
    picture.width / picture.height > 1.2
  );
}

/*
 * The picture size of an image column, as `1080×1350`, when all its takes share one; else null.
 */
function sizeLabel(column: Column): string | null {
  const sizes = new Set(
    column.takes.map((take) =>
      take.record?.type === 'image' && take.picture !== null
        ? `${take.picture.width}×${take.picture.height}`
        : null,
    ),
  );
  const [only] = [...sizes];
  return sizes.size === 1 && only !== undefined ? only : null;
}

function MediaMode({ props, mark }: { props: CentreProps; mark: StageMark }) {
  const { stage, selection, layout, stageOnly } = props;
  const open = openGateHere(props);
  const decision =
    open === undefined ? null : (
      <div className="mdecide">
        <GateDecision centre={props} open={open} shown={new Set()} />
      </div>
    );
  const columns = boardColumns(props.state, props.events, props.assets, stageOnly ? stage : null);
  const stageOnlyButton = (
    <button
      type="button"
      className="btn sm"
      aria-pressed={stageOnly}
      onClick={props.toggleStageOnly}
    >
      This stage only
    </button>
  );
  if (columns.length === 0) {
    let text = 'Takes show here as the agent adds them, one column per slot.';
    if (mark.status === 'skipped') text = 'The agent skipped this stage.';
    if (stageOnly) text = 'No takes were made in this stage.';
    if (mark.status === 'todo') text = NOT_REACHED[stage];
    if (defaultMode(stage) === 'document') {
      text = 'This stage has no media. Switch to document mode with D.';
    }
    return (
      <>
        {decision}
        {(decision === null || stageOnly) && <Empty title={emptyTitle(mark)} text={text} />}
        {stageOnly && <div className="mbar center">{stageOnlyButton}</div>}
      </>
    );
  }
  const takes = columns.reduce((sum, column) => sum + column.takes.length, 0);
  const staged = stagedTake(columns, selection?.kind === 'asset' ? selection.asset : null);
  const toolbar = (
    <span className="mbar">
      <span className="meta num">
        {columns.length} {columns.length === 1 ? 'slot' : 'slots'} · {takes}{' '}
        {takes === 1 ? 'take' : 'takes'}
        {stageOnly ? ' · this stage' : ' · whole run'}
        {layout !== null && !layout.includes('batch') && ` · drawn as a batch board (${layout})`}
      </span>
      {stageOnlyButton}
      <button
        type="button"
        className="btn sm"
        aria-pressed={props.safeZones}
        onClick={props.toggleSafeZones}
      >
        Safe zones
      </button>
    </span>
  );
  return (
    <div className="media">
      {decision}
      {/* The columns are never empty here, so a take is always on stage. */}
      {staged !== null && (
        <Spotlight
          take={staged.take}
          slot={staged.slot}
          n={staged.n}
          safe={props.safeZones}
          assets={props.assets}
          toolbar={toolbar}
        />
      )}
      <div className="board" role="group" aria-label="Filmstrip">
        {columns.map((column) => (
          <section
            className={isWide(column) ? 'col wide' : 'col'}
            key={column.slot}
            aria-label={`Slot ${column.slot}`}
          >
            <span className="lbl">
              {column.slot}
              {sizeLabel(column) !== null && <span className="sz num">{sizeLabel(column)}</span>}
            </span>
            <div className="reel">
              {boardItems(column.takes).map((item) =>
                item.kind === 'stems' ? (
                  <StemsTile
                    key={`stems-${item.source}`}
                    item={item}
                    selected={staged?.take.id ?? null}
                    onSelect={(asset) => props.select({ kind: 'asset', asset })}
                  />
                ) : (
                  <Tile
                    key={item.take.id}
                    take={item.take}
                    n={item.n}
                    on={staged?.take.id === item.take.id}
                    safe={props.safeZones}
                    assets={props.assets}
                    onSelect={() => props.select({ kind: 'asset', asset: item.take.id })}
                  />
                ),
              )}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

/**
 * The centre of the workbench: the selected stage as a document (its `say` lines, composed
 * blocks, the delivery table at W6 and the stage gate) or as media (a batch board of the run's
 * takes, or of the stage's only; the review room in W5). In both modes a gate that waits at the stage shows what it
 * decides, with its answers.
 */
export function Centre(props: CentreProps) {
  const mark = stageMarks(props.state).find((entry) => entry.stage === props.stage)!;
  // Review rounds in media mode take the rounds shape: the review room.
  if (props.mode === 'media' && props.stage === 'W5' && props.review !== undefined) {
    return <ReviewRoom centre={props} review={props.review} />;
  }
  return props.mode === 'document' ? (
    <DocumentMode props={props} mark={mark} />
  ) : (
    <MediaMode props={props} mark={mark} />
  );
}
