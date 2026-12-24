import * as Dialog from '@radix-ui/react-dialog';
import {
  type CSSProperties,
  type ReactNode,
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { AssetRecord, RunState } from '../../../src/core/pure.js';
import { mediaUrl, timeText } from '../centre/model.js';
import { SNAPSHOT_MODE, inSnapshot } from '../data/mode.js';
import { type GateView, clockText } from '../model/run-view.js';
import { DetailLines } from '../shell/parts.js';
import { PartPicture, PartPlayer, PartSound } from './PartMedia.js';
import { StepList } from './StepList.js';
import type { NowModel } from './model.js';
import {
  type NowPart,
  fullName,
  madeParts,
  mainFiles,
  newestPart,
  stateFilters,
  tileAspect,
} from './parts.js';
import type { NowControl } from './useNow.js';
import './now.css';

/**
 * How many lines of news show before the user asks for all.
 */
const NEWS_LINES = 6;

/*
 * How long ago a time was, in whole units.
 */
function agoText(at: string, now: number): string {
  const minutes = Math.floor((now - Date.parse(at)) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h ago` : `${Math.floor(hours / 24)} d ago`;
}

/*
 * When the last new file came. A shared copy does not move on, so it shows the time itself.
 */
function LastOutput({ at }: { at: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 20_000);
    return () => clearInterval(timer);
  }, []);
  // A new file may be newer than the last tick.
  const text = SNAPSHOT_MODE ? clockText(at) : agoText(at, Math.max(now, Date.parse(at)));
  return <span data-testid="now-last">Last new output: {text}</span>;
}

const times = (part: NowPart) =>
  part.startS === null || part.endS === null
    ? null
    : [part.startS, part.endS].map((s) => timeText(s).replace(/\.0$/, '')).join(' to ');

/*
 * A part in the grid: its picture, its name and its state. A sound plays in place. It renders
 * again only when its part changes, not with each picture that loads in the grid.
 */
const Tile = memo(function Tile(props: {
  part: NowPart;
  on: boolean;
  onOpen: (id: string) => void;
  onAspect: (asset: string, aspect: number) => void;
}) {
  const { part, onAspect } = props;
  const name = part.number ?? part.title;
  const sound = part.view?.record.type === 'audio' ? part.view : null;
  const empty = part.outputs.length === 0;
  return (
    <li className={sound === null ? 'ntile' : 'ntile sound'} data-state={part.state}>
      {sound !== null && <PartSound view={sound} label={part.title} />}
      <button
        type="button"
        data-testid={`now-part-${part.id}`}
        aria-current={props.on ? 'true' : undefined}
        aria-label={`${fullName(part)}: ${part.stateText}`}
        title={part.title}
        disabled={empty}
        onClick={() => props.onOpen(part.id)}
      >
        {sound === null && (
          <span className={empty ? 'npic none' : 'npic'}>
            <PartPicture
              part={part}
              onAspect={(aspect) => part.view !== null && onAspect(part.view.record.id, aspect)}
            />
          </span>
        )}
        <span className="nname">{name}</span>
        <span className="nstate">{part.stateText}</span>
      </button>
    </li>
  );
});

/*
 * The parts as tiles in the aspect their pictures share; fewer parts get larger tiles.
 */
function Grid(props: {
  label: string;
  parts: readonly NowPart[];
  /**
   * The parts before the filter: the tiles keep one size whatever the filter shows.
   */
  all: readonly NowPart[];
  selected: string | null;
  onOpen: (id: string) => void;
}) {
  const { parts } = props;
  // The aspect of each loaded picture, by asset; the log gives the others where it holds them.
  const [loaded, setLoaded] = useState<Readonly<Record<string, number>>>({});
  const onAspect = useCallback((asset: string, size: number) => {
    setLoaded((all) => (all[asset] === size ? all : { ...all, [asset]: size }));
  }, []);
  const aspect = tileAspect(
    props.all.flatMap(({ view }) =>
      view === null ? [] : (view.aspect ?? loaded[view.record.id] ?? []),
    ),
  );
  const width = (aspect < 0.9 ? 84 : aspect < 1.2 ? 104 : 136) * (props.all.length > 12 ? 1 : 1.5);
  return (
    <ul
      className="ngrid"
      aria-label={props.label}
      data-testid="now-grid"
      style={{ '--tile-ar': aspect, '--tile': `${Math.round(width)}px` } as CSSProperties}
    >
      {parts.map((part) => (
        <Tile
          key={part.id}
          part={part}
          on={part.id === props.selected}
          onOpen={props.onOpen}
          onAspect={onAspect}
        />
      ))}
    </ul>
  );
}

/*
 * What the page knows of one part: its newest file to play, its state, why it needs a fix, and
 * its files.
 */
function PartDetail(props: {
  part: NowPart;
  heading: ReactNode;
  onReview: (deliverable: string, version: number) => void;
}) {
  const { part } = props;
  const shown = part.view?.output ?? part.current;
  const version = shown === null ? null : /^v(\d+)$/.exec(shown.name);
  const when = times(part);
  return (
    <div className="ndetail" data-state={part.state} data-testid="now-detail">
      <PartPlayer part={part} />
      <div className="nwhat">
        {props.heading}
        <span className="nstate">{part.stateText}</span>
        {when !== null && part.endS !== 1 && <span className="meta num">{when}</span>}
      </div>
      {part.reason !== null && (
        <p className="nreason">
          <b>What to fix:</b> {part.reason}
        </p>
      )}
      {part.viewNote !== null && <p className="meta">{part.viewNote}</p>}
      {shown !== null && (
        <div className="nacts">
          <span className="meta">
            {shown.name} · {clockText(shown.at)}
            {part.outputs.length > 1 && ` · ${part.outputs.length} files so far`}
          </span>
          {shown.record !== undefined && inSnapshot(shown.asset) && (
            <a className="nlink" href={mediaUrl(shown.record)} target="_blank" rel="noreferrer">
              Open the file
            </a>
          )}
          {version !== null && (
            <button
              type="button"
              className="nlink"
              onClick={() => props.onReview(part.id, Number(version[1]))}
            >
              Open in the review room
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/*
 * The parts of one video on its time line, each as wide as it is long.
 */
function TimeStrip(props: {
  label: string;
  parts: readonly NowPart[];
  selected: string | null;
  onOpen: (id: string) => void;
}) {
  return (
    <ol className="nstrip" aria-label={props.label} data-testid="now-strip">
      {props.parts.map((part, index) => (
        <li key={part.id} data-state={part.state} style={{ flexGrow: part.endS! - part.startS! }}>
          <button
            type="button"
            aria-current={part.id === props.selected ? 'true' : undefined}
            aria-label={`${part.title}, ${times(part)}: ${part.stateText}`}
            title={`${part.title}, ${times(part)}`}
            disabled={part.outputs.length === 0}
            onClick={() => props.onOpen(part.id)}
          >
            {index + 1}
          </button>
        </li>
      ))}
    </ol>
  );
}

/*
 * The shots of the finished files. While none has a file of its own there is nothing to look at,
 * so they show as a plain list.
 */
function Pieces(props: { model: NowModel; selected: string | null; onOpen: (id: string) => void }) {
  const { model } = props;
  const { pieces, pieceNoun } = model;
  if (pieces.length === 0) return null;
  return (
    <section className="npieces" aria-label={`The ${pieceNoun.many}`}>
      {model.strip && (
        <TimeStrip label={`The ${pieceNoun.many} in time`} parts={pieces} {...props} />
      )}
      {madeParts(pieces).length > 0 ? (
        <Grid
          label={`The ${pieceNoun.many}`}
          parts={pieces}
          all={pieces}
          selected={props.selected}
          onOpen={props.onOpen}
        />
      ) : (
        <ol className="nshots">
          {pieces.map((part) => (
            <li key={part.id}>
              <span>{part.title}</span>
              {model.strip && <span className="meta num">{times(part)}</span>}
              {part.state === 'todo' && <span className="meta">{part.stateText}</span>}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/*
 * The filter chips of the grid, with the count of each state.
 */
function Filters({ control, ended }: { control: NowControl; ended: boolean }) {
  const { model, filter, setFilter } = control;
  const filters = stateFilters(model.files, ended);
  if (filters.length < 2) return null;
  const chip = (state: typeof filter, label: string, count: number) => (
    <button
      key={label}
      type="button"
      className="nchip"
      aria-pressed={filter === state}
      onClick={() => setFilter(state)}
    >
      {label} <span className="num">{count}</span>
    </button>
  );
  return (
    <div className="nchips" role="group" aria-label={`Filter the ${model.fileNoun.many}`}>
      {chip(null, 'All', model.files.length)}
      {filters.map(({ state, label, count }) => chip(state, label, count))}
    </div>
  );
}

/*
 * The finished files of one work, each a button that shows it in the large preview.
 */
function FileButtons(props: {
  files: readonly NowPart[];
  selected: string;
  onOpen: (id: string) => void;
}) {
  return (
    <ul className="nfilebar" aria-label="The files this job makes" data-testid="now-files">
      {props.files.map((file) => (
        <li key={file.id} data-state={file.state}>
          <button
            type="button"
            aria-current={file.id === props.selected ? 'true' : undefined}
            disabled={file.outputs.length === 0}
            onClick={() => props.onOpen(file.id)}
          >
            <b>{fullName(file)}</b> <span className="nstate">{file.stateText}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/*
 * What came out: one work as a large preview with its files and parts, or many files as a grid.
 */
function Results(props: {
  control: NowControl;
  ended: boolean;
  onReview: (deliverable: string, version: number) => void;
}) {
  const { control } = props;
  const { model, filter, part, setPart } = control;
  const { files, pieces, fileNoun } = model;
  const opener = useRef<Element | null>(null);
  if (model.layout === 'one') {
    // The finished file once there is one; until then the newest shot.
    const shown =
      part ??
      newestPart(madeParts(mainFiles(files))) ??
      newestPart(pieces) ??
      newestPart(files) ??
      files[0]!;
    return (
      <div className="nresults">
        <PartDetail part={shown} onReview={props.onReview} heading={<h2>{fullName(shown)}</h2>} />
        {files.length + pieces.length > 1 && (
          <FileButtons files={files} selected={shown.id} onOpen={setPart} />
        )}
        <Pieces model={model} selected={shown.id} onOpen={setPart} />
      </div>
    );
  }
  if (files.length === 0) return null;
  return (
    <div className="nresults">
      <Filters control={control} ended={props.ended} />
      <Grid
        label={`The ${fileNoun.many}`}
        parts={filter === null ? files : files.filter((entry) => entry.state === filter)}
        all={files}
        selected={null}
        onOpen={setPart}
      />
      <Pieces model={model} selected={null} onOpen={setPart} />
      <Dialog.Root open={part !== null} onOpenChange={(open) => !open && setPart(null)}>
        <Dialog.Portal>
          <Dialog.Overlay className="pal-overlay" />
          {part !== null && (
            <Dialog.Content
              className="nbox"
              aria-describedby={undefined}
              // The box has no trigger of its own: the focus goes back to what opened it.
              onOpenAutoFocus={() => {
                opener.current = document.activeElement;
              }}
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                (opener.current as HTMLElement | null)?.focus();
              }}
            >
              <PartDetail
                part={part}
                onReview={props.onReview}
                heading={<Dialog.Title>{fullName(part)}</Dialog.Title>}
              />
              <Dialog.Close asChild>
                <button type="button" className="btn">
                  Close <span className="kbd">Esc</span>
                </button>
              </Dialog.Close>
            </Dialog.Content>
          )}
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}

/*
 * What happened, newest first.
 */
function News({ control }: { control: NowControl }) {
  const { news } = control.model;
  if (news.length === 0) return null;
  const { allNews } = control;
  return (
    <section className={allNews ? 'nnews all' : 'nnews'} aria-label="What happened">
      <h2>What happened</h2>
      <ol data-testid="now-news">
        {(allNews ? news : news.slice(0, NEWS_LINES)).map((line, index) => (
          <li key={`${line.at} ${index}`} data-kind={line.kind}>
            <time className="num" dateTime={line.at}>
              {clockText(line.at)}
            </time>
            <p>{line.text}</p>
          </li>
        ))}
      </ol>
      <button type="button" className="nlink" aria-pressed={allNews} onClick={control.toggleNews}>
        {allNews ? 'Show less' : `Show all in full (${news.length})`}
      </button>
    </section>
  );
}

/**
 * The Now view of a run: where the job is and what waits on the user, its steps, what came out
 * so far, and what happened. It always shows the run as it is now, never a replayed event.
 */
export function NowView(props: {
  control: NowControl;
  state: RunState;
  assets: readonly AssetRecord[];
  /**
   * The open gate, which the bar above asks, or null.
   */
  gate: GateView | null;
  /**
   * The pause and stop buttons, or null when the reader has none.
   */
  controls: ReactNode;
  /**
   * Opens a version in the review room.
   */
  onReview: (deliverable: string, version: number) => void;
  /**
   * Opens the full question of the gate, with everything it asks about.
   */
  onGate: () => void;
}) {
  const { control, state, assets, gate } = props;
  const { model } = control;
  const running = model.phase !== 'finished' && model.phase !== 'stopped';
  const steps = <StepList control={control} state={state} assets={assets} />;
  const results = <Results control={control} ended={state.ended} onReview={props.onReview} />;
  const one = model.layout === 'one';
  // A finished job shows its files first; a running one, its progress.
  const resultsFirst = one || model.phase === 'finished';
  return (
    <main className="nview" data-phase={model.phase} data-testid="now">
      <header className="nhead">
        <div>
          <h1>{model.headline}</h1>
          <p>
            <span>{model.sub}</span>
            {running && model.lastOutputAt !== null && <LastOutput at={model.lastOutputAt} />}
          </p>
        </div>
        {running && props.controls}
      </header>
      {gate !== null && (
        <section className="ngate" aria-label="The question" data-testid="now-gate">
          {gate.lines.length > 0 && <DetailLines lines={gate.lines} />}
          <button type="button" className="nlink" onClick={props.onGate}>
            See the full question
          </button>
        </section>
      )}
      <div className="nbody">
        <div className="nmain">
          {!resultsFirst && steps}
          {results}
          {resultsFirst && !one && steps}
        </div>
        <div className="nside">
          {/* The preview and the parts of one file need the main column to themselves. */}
          {one && steps}
          <News control={control} />
        </div>
      </div>
    </main>
  );
}
