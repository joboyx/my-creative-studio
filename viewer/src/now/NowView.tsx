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
import type { AssetRecord, RunState, StudioEvent } from '../../../src/core/pure.js';
import { mediaUrl, timeText } from '../centre/model.js';
import { SNAPSHOT_MODE, inSnapshot } from '../data/mode.js';
import { AgentLine } from '../results/AgentLine.js';
import { type GateView, dayClockText } from '../model/run-view.js';
import { DetailLines } from '../shell/parts.js';
import { PartPicture, PartPlayer, PartSound } from './PartMedia.js';
import { NewsFile, StepList } from './StepList.js';
import { type NowModel, type Reopened, reopenedText } from './model.js';
import {
  type NowPart,
  canOpen,
  fullName,
  madeParts,
  mainFiles,
  newestPart,
  stateFilters,
  statusText,
  tileAspect,
} from './parts.js';
import type { NowControl } from './useNow.js';
import { type WorkLine, quietText, spanText } from './work.js';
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
 * The time now, read again every `ms`.
 */
function useClock(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(timer);
  }, [ms]);
  return now;
}

function Since({ at }: { at: string }) {
  return <span className="meta num">{spanText(useClock(1000) - Date.parse(at))}</span>;
}

/*
 * Says that nothing new came for a while, so the user knows whether to go on waiting.
 */
function Quiet({ since, ...props }: { since: string; work: readonly WorkLine[]; limit: number }) {
  const text = quietText(since, props.work, useClock(20_000), props.limit);
  return text === null ? null : <p data-testid="now-quiet">{text}</p>;
}

/*
 * What is being worked on now, each piece with its running time, and what broke.
 */
function WorkList({ lines }: { lines: readonly WorkLine[] }) {
  if (lines.length === 0) return null;
  return (
    <ul className="nworks" aria-label="Work" data-testid="now-work">
      {lines.map(({ id, text, since }) => (
        <li key={id} className="nwork" data-live={since !== null}>
          <span>{text}</span> {since !== null && <Since at={since} />}
        </li>
      ))}
    </ul>
  );
}

/*
 * How a part does, and next to it that it is being worked on or that the work on it broke.
 */
function Status({ part: { stateText, work } }: { part: NowPart }) {
  return (
    <>
      <span className="nstate">{stateText}</span>{' '}
      {work !== null && (
        <span className="nwork" data-live={work.live}>
          {work.text}
        </span>
      )}
    </>
  );
}

/*
 * When the last new file came. A shared copy does not move on, so it shows the time itself.
 */
function LastOutput({ at }: { at: string }) {
  const now = useClock(20_000);
  // A new file may be newer than the last tick.
  const text = SNAPSHOT_MODE ? dayClockText(at) : agoText(at, Math.max(now, Date.parse(at)));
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
  const empty = !canOpen(part);
  return (
    <li className={sound === null ? 'ntile' : 'ntile sound'} data-state={part.state}>
      {sound !== null && <PartSound view={sound} label={part.title} />}
      <button
        type="button"
        data-testid={`now-part-${part.id}`}
        aria-current={props.on ? 'true' : undefined}
        aria-label={`${fullName(part)}: ${statusText(part)}`}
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
        <Status part={part} />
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
  // An early result does not change the shape that the files give the tiles.
  const filed = props.all.filter((part) => part.outputs.length > 0);
  const aspect = tileAspect(
    (filed.length > 0 ? filed : props.all).flatMap(({ view }) =>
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
        <Status part={part} />
        {/* Legacy only: a plan from before the times were optional gives a picture 0 to 1. */}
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
            {shown.name} · {dayClockText(shown.at)}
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
            aria-label={`${part.title}, ${times(part)}: ${statusText(part)}`}
            title={`${part.title}, ${times(part)}`}
            disabled={!canOpen(part)}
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
 * The shots of the finished files. While none has a file or an early result there is nothing to
 * look at, so they show as a plain list.
 */
function Pieces(props: { model: NowModel; selected: string | null; onOpen: (id: string) => void }) {
  const { pieces, strip, groups } = props.model;
  if (groups.length === 0) return <Shots {...props} pieces={pieces} strip={strip} />;
  return groups.map((group) => <Shots key={group.file?.id ?? ''} {...props} {...group} />);
}

/*
 * The shots of one finished file, under its name, or all of them.
 */
function Shots(props: {
  model: NowModel;
  file?: NowPart | undefined;
  pieces: readonly NowPart[];
  strip: boolean;
  selected: string | null;
  onOpen: (id: string) => void;
}) {
  const { pieces, strip, file } = props;
  const { pieceNoun } = props.model;
  if (pieces.length === 0) return null;
  return (
    <section
      className="npieces"
      aria-label={`The ${pieceNoun.many}${file === undefined ? '' : ` of ${fullName(file)}`}`}
    >
      {file !== undefined && <h2>{fullName(file)}</h2>}
      {strip && <TimeStrip label={`The ${pieceNoun.many} in time`} parts={pieces} {...props} />}
      {pieces.some((part) => canOpen(part) && part.state !== 'rejected') ? (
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
              {strip && <span className="meta num">{times(part)}</span>}
              {(part.state === 'todo' || part.work !== null) && <Status part={part} />}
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
            disabled={!canOpen(file)}
            onClick={() => props.onOpen(file.id)}
          >
            <b>{fullName(file)}</b> <Status part={file} />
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
              {dayClockText(line.at)}
            </time>
            <p>{line.text}</p>
            {line.record !== undefined && <NewsFile record={line.record} />}
          </li>
        ))}
      </ol>
      <button type="button" className="nlink" aria-pressed={allNews} onClick={control.toggleNews}>
        {allNews ? 'Show less' : `Show all in full (${news.length})`}
      </button>
    </section>
  );
}

/*
 * The note that opened the job again: its words, the part it is for with a way to it, what the
 * agent answered, and whether an agent has it.
 */
function ReopenedFor(props: {
  reopened: Reopened;
  headline: string;
  onOpen: (id: string) => void;
}) {
  const { text, part, answer } = props.reopened;
  const title = reopenedText(SNAPSHOT_MODE);
  return (
    <>
      {props.headline !== title && <h2>{title}</h2>}
      <blockquote>{text}</blockquote>
      {part !== null && (
        <p className="nacts">
          <span>
            For <b>{fullName(part)}</b>: {statusText(part)}
          </span>
          <button type="button" className="nlink" onClick={() => props.onOpen(part.id)}>
            Show it
          </button>
        </p>
      )}
      {answer !== null && (
        <p>
          <b>The agent answered:</b> {answer}
        </p>
      )}
    </>
  );
}

/**
 * The Now view of a run: where the job is and what waits on the user, its steps, what came out
 * so far, and what happened. It always shows the run as it is now, never a replayed event.
 */
export function NowView(props: {
  control: NowControl;
  state: RunState;
  events: readonly StudioEvent[];
  assets: readonly AssetRecord[];
  /**
   * The project folder.
   */
  project: string;
  /**
   * The open gate, which the bar above asks, or null.
   */
  gate: GateView | null;
  /**
   * The pause and stop buttons, or null when the reader has none.
   */
  controls: ReactNode;
  /**
   * The minutes with nothing new after which the view says so; 0 never.
   */
  quietMinutes: number;
  /**
   * Opens a version in the review room.
   */
  onReview: (deliverable: string, version: number) => void;
  /**
   * Opens the full question of the gate, with everything it asks about.
   */
  onGate: () => void;
  /**
   * Opens Results.
   */
  onResults: () => void;
}) {
  const { control, state, assets, gate } = props;
  const { model } = control;
  const ready = model.results.length;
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
          {model.now !== null && (
            <p data-testid="now-current">
              <span>
                Step now: <b>{model.now.name}</b>
              </span>
              {model.now.expect !== undefined && <span>You will see: {model.now.expect}</span>}
            </p>
          )}
          {model.quietSince !== null && (
            <Quiet since={model.quietSince} work={model.work} limit={props.quietMinutes} />
          )}
          {ready > 0 && (
            <p>
              <button type="button" className="nlink" onClick={props.onResults}>
                {ready === 1 ? 'See the finished file' : `See the ${ready} finished files`} in
                Results
              </button>
            </p>
          )}
        </div>
        {running && props.controls}
      </header>
      {model.reopened !== null && (
        <section
          className="nreopened"
          aria-label="The note that opened the job again"
          data-testid="now-reopened"
        >
          <ReopenedFor
            reopened={model.reopened}
            headline={model.headline}
            onOpen={control.setPart}
          />
          <AgentLine
            project={props.project}
            run={state.run ?? ''}
            state={state}
            events={props.events}
            quietMinutes={props.quietMinutes}
          />
        </section>
      )}
      <WorkList lines={model.work} />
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
