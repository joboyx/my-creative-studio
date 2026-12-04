import {
  type CSSProperties,
  Fragment,
  type ReactNode,
  type RefObject,
  Suspense,
  lazy,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { AssetRecord } from '../../../src/core/pure.js';
import {
  type CheckResult,
  type Stage,
  deliveryBlockers,
  wrapReport,
} from '../../../src/core/pure.js';
import { WrapView } from './Wrap.js';
import {
  STAGES,
  type StageMark,
  clockText,
  defaultMode,
  finalPassNote,
  signerText,
  stageMarks,
  stageOfGate,
  statusText,
} from '../model/run-view.js';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Model3D } from '../review/Model3D.js';
import { ReviewRoom } from '../review/ReviewRoom.js';
import type { CentreProps } from '../shell/centre-slot.js';
import { CheckSummary, EmptyIcon } from '../shell/parts.js';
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
  stagedTake,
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

function Empty({ mark, title, text }: { mark: StageMark; title: string; text: string }) {
  const kind = mark.status === 'todo' ? 'todo' : mark.status === 'skipped' ? 'skipped' : 'media';
  return (
    <div className="empty" data-testid="centre-empty">
      <EmptyIcon kind={kind} />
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
 * or signed off, marked when the agent changed what the user approved. A final pass says what it
 * no longer covers, by the CLI's rules (`finalPassNote`), also when the run changed so much that
 * the final gate waits again. Nothing while the stage has not reached its gate.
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
  const passNote = mark.gate === 'final' ? finalPassNote(centre.state) : null;
  const passed =
    passNote === null ? null : (
      <p className="meta" data-testid="final-pass-note">
        {passNote}
      </p>
    );
  if (mark.status === 'waiting' && passed !== null) {
    return (
      <div className="gate" data-testid="inline-gate">
        <div className="h">
          <span className="lbl">Gate · {mark.gate}</span>
          <span className="chip" data-tone="warn">
            your pass no longer covers the run
          </span>
        </div>
        {passed}
      </div>
    );
  }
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
        {mark.signedBy === null ? statusText(mark) : `by ${signerText(mark)}`}
      </span>
      {passed}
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
              <tr key={row.path} data-superseded={row.superseded ? 'true' : undefined}>
                <td>
                  {row.deliverable} <span className="meta">for {row.platform}</span>
                  {row.superseded && (
                    <span className="meta" data-testid="superseded">
                      {' '}
                      · superseded, not delivered
                    </span>
                  )}
                  {/* A narrow column wraps the path after a slash, never inside a name. */}
                  <span className="path num">
                    {row.path.split('/').map((part, index, parts) => {
                      const text = index < parts.length - 1 ? `${part}/` : part;
                      return (
                        <Fragment key={index}>
                          <span>{row.superseded ? <s>{text}</s> : text}</span>
                          {index < parts.length - 1 && <wbr />}
                        </Fragment>
                      );
                    })}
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
  // The wrap report shows at W7 once the run ended or stopped, or entered the wrap stage.
  const wrapped = stage === 'W7' && (state.ended || state.stopped || state.stages.includes('W7'));
  const changes = approvalChanges(props.events);
  const changed = changedBlocks(changes);
  const shown = new Set(items.flatMap((item) => (item.kind === 'block' ? [item.doc.id] : [])));
  if (
    items.length === 0 &&
    !delivery &&
    !wrapped &&
    mark.status !== 'signed' &&
    mark.status !== 'waiting'
  ) {
    return (
      <Empty
        mark={mark}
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
      {/* The run above the stage's own heading; the heading names the stage once. */}
      <div className="crumb">
        RUN / <span>{state.title ?? state.run}</span>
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
      {wrapped && (
        <WrapView
          report={
            props.wrap ??
            wrapReport({ state: props.state, events: props.events, assets: props.assets })
          }
          assets={props.assets}
        />
      )}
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
    // A frame of the take: it plays on the stage above the filmstrip, never from the tile.
    media = (
      <video
        src={videoUrl(record, take.durationS)}
        preload="metadata"
        muted
        playsInline
        tabIndex={-1}
      />
    );
  } else if (record?.type === 'image') {
    media = <img src={mediaUrl(record)} alt={`Take ${props.n}`} />;
  } else if (record?.type === 'model3d') {
    media = (
      <Model3D src={mediaUrl(record)} alt={`Take ${props.n}, 3D model`} interactive={false} />
    );
  }
  // A tile takes the aspect of its picture; an image shows on a checkerboard for transparency.
  const image = record?.type === 'image';
  return (
    <div className={`tk ${take.status}${on ? ' on' : ''}`} data-testid={`take-${take.id}`}>
      <div
        className={`tile${image ? ' img' : ''}${record?.type === 'model3d' ? ' model3d' : ''}`}
        style={aspectStyle(take)}
        onClick={props.onSelect}
      >
        {media}
        {props.safe && record?.type === 'video' && <span className="safe" aria-hidden="true" />}
      </div>
      <TileFoot take={take} n={props.n} on={on} onSelect={props.onSelect} />
    </div>
  );
}

/*
 * The aspect of a take's picture as the `--ar` number the stylesheet sizes frames with, or
 * nothing when no size was measured (the stylesheet's default aspect applies).
 */
function aspectStyle(take: Take): CSSProperties | undefined {
  const { picture } = take;
  const type = take.record?.type;
  if (picture === null || (type !== 'video' && type !== 'image')) return undefined;
  return { '--ar': String(picture.width / picture.height) } as CSSProperties;
}

/*
 * The caption of a take beside its frame: its number and status, then its checks in one line.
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
    <div className="tmeta">
      <div className="cap">
        <button type="button" aria-pressed={props.on} onClick={props.onSelect}>
          {props.label ?? `take ${props.n}`}
        </button>
        <span className="chip" data-tone={STATUS_TONE[take.status]}>
          {take.status}
        </span>
      </div>
      <CheckSummary checks={take.checks} />
    </div>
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
          style={sound === null ? aspectStyle(take) : undefined}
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

/*
 * How many takes of the filmstrip lie past each of its edges, so the strip can say what is out
 * of view. It counts again when the strip scrolls or changes size, and when `key` changes.
 */
function useHiddenTakes(
  ref: RefObject<HTMLDivElement | null>,
  key: string,
): { before: number; after: number } {
  const [hidden, setHidden] = useState({ before: 0, after: 0 });
  useEffect(() => {
    const board = ref.current;
    if (board === null) return;
    const count = () => {
      const edge = board.getBoundingClientRect();
      let before = 0;
      let after = 0;
      for (const take of board.querySelectorAll('.tk')) {
        const box = take.getBoundingClientRect();
        if (box.right > edge.right + 1) after += 1;
        else if (box.left < edge.left - 1) before += 1;
      }
      setHidden((last) =>
        last.before === before && last.after === after ? last : { before, after },
      );
    };
    count();
    board.addEventListener('scroll', count, { passive: true });
    const observer = new ResizeObserver(count);
    observer.observe(board);
    return () => {
      board.removeEventListener('scroll', count);
      observer.disconnect();
    };
  }, [ref, key]);
  return hidden;
}

function MediaMode({ props, mark }: { props: CentreProps; mark: StageMark }) {
  const { stage, selection, layout, stageOnly } = props;
  const boardRef = useRef<HTMLDivElement>(null);
  const columns = boardColumns(props.state, props.events, props.assets, stageOnly ? stage : null);
  const staged = stagedTake(columns, selection?.kind === 'asset' ? selection.asset : null);
  const stagedId = staged?.take.id ?? null;
  const takeIds = columns.flatMap((column) => column.takes.map((take) => take.id)).join(' ');
  const hidden = useHiddenTakes(boardRef, takeIds);
  /*
   * The take on stage stays in view in the filmstrip, also when H and L step past its edge. The
   * strip scrolls sideways only: the page itself never moves.
   */
  useEffect(() => {
    const board = boardRef.current;
    const card = board?.querySelector('.tk.on');
    if (board === null || board === undefined || card === null || card === undefined) return;
    const edge = board.getBoundingClientRect();
    const box = card.getBoundingClientRect();
    // Clear of the faded edge (40 px in styles.css) where the strip has room for it.
    const room = Math.max(0, Math.min(40, (edge.width - box.width) / 2));
    if (box.left < edge.left + room) board.scrollLeft -= edge.left + room - box.left;
    else if (box.right > edge.right - room) board.scrollLeft += box.right - (edge.right - room);
  }, [stagedId]);
  const scrollStrip = (direction: number) => {
    const board = boardRef.current;
    board?.scrollBy({ left: direction * board.clientWidth * 0.8 });
  };
  const open = openGateHere(props);
  const decision =
    open === undefined ? null : (
      <div className="mdecide">
        <GateDecision centre={props} open={open} shown={new Set()} />
      </div>
    );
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
        {(decision === null || stageOnly) && (
          <Empty mark={mark} title={emptyTitle(mark)} text={text} />
        )}
        {stageOnly && <div className="mbar center">{stageOnlyButton}</div>}
      </>
    );
  }
  const takes = columns.reduce((sum, column) => sum + column.takes.length, 0);
  // Safe zones frame a video: an image, audio or 3D board has no use for them.
  const video = columns.some((column) =>
    column.takes.some((take) => take.record?.type === 'video'),
  );
  const toolbar = (
    <span className="mbar">
      <span className="meta num">
        {columns.length} {columns.length === 1 ? 'slot' : 'slots'} · {takes}{' '}
        {takes === 1 ? 'take' : 'takes'}
        {stageOnly ? ' · this stage' : ' · whole run'}
        {layout !== null && !layout.includes('batch') && ` · drawn as a batch board (${layout})`}
      </span>
      {stageOnlyButton}
      {video && (
        <button
          type="button"
          className="btn sm"
          aria-pressed={props.safeZones}
          onClick={props.toggleSafeZones}
        >
          Safe zones
        </button>
      )}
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
      {/*
       * The filmstrip: one short row of takes under the stage. When takes lie past an edge, that
       * edge fades and a button says how many, and scrolls to them.
       */}
      <div
        className="film"
        data-overflow={hidden.before + hidden.after > 0 || undefined}
        data-before={hidden.before > 0 || undefined}
        data-after={hidden.after > 0 || undefined}
      >
        <div className="board" role="group" aria-label="Filmstrip" ref={boardRef}>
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
        {/* Both buttons sit together after the strip, so the strip starts at the pane's edge. */}
        <div className="mores">
          {hidden.before > 0 && (
            <button
              type="button"
              className="more before"
              aria-label={`Scroll the filmstrip back: ${hidden.before} more ${hidden.before === 1 ? 'take' : 'takes'}`}
              onClick={() => scrollStrip(-1)}
            >
              <ChevronLeft size={14} aria-hidden="true" />
              <span className="num">{hidden.before}</span>
            </button>
          )}
          {hidden.after > 0 && (
            <button
              type="button"
              className="more after"
              aria-label={`Scroll the filmstrip on: ${hidden.after} more ${hidden.after === 1 ? 'take' : 'takes'}`}
              onClick={() => scrollStrip(1)}
            >
              <span className="num">{hidden.after}</span>
              <span className="wd"> more</span>
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          )}
        </div>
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
