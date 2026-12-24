import { type CSSProperties, useCallback, useState } from 'react';
import type { AssetRecord } from '../../../src/core/pure.js';
import { durationOf, mediaUrl, timeText } from '../centre/model.js';
import { inSnapshot } from '../data/mode.js';
import { PartPicture } from '../now/PartMedia.js';
import { tileAspect } from '../now/parts.js';
import { Composer, NoteList, VersionButtons } from '../review/Notes.js';
import { Player } from '../review/Player.js';
import { type Draft, round2 } from '../review/model.js';
import { shownMedia } from '../review/motion.js';
import { useSendNote } from '../review/useNotes.js';
import { EmptyIcon } from '../shell/parts.js';
import { AgentLine, type AgentLineProps } from './AgentLine.js';
import {
  type ResultFile,
  type ResultVersion,
  downloadsOf,
  platformsOf,
  resultNotes,
} from './model.js';
import type { ResultsControl } from './useResults.js';
import '../now/now.css';
import './results.css';

const NOTE_WORDS = {
  title: 'Ask for a change',
  label: 'What should change?',
  placeholder: 'What should change?',
  send: 'Send note',
};

/*
 * A length as people say it: `0:27`, or `2.4 s` for a very short file.
 */
function lengthText(seconds: number): string {
  if (seconds < 10) return `${Number(seconds.toFixed(1))} s`;
  return timeText(Math.round(seconds)).replace(/\.0$/, '');
}

/*
 * How many files show their cards beside a large player, not the player beside a grid.
 */
const FEW = 3;

/*
 * What a file told once it loaded, where the log does not hold it.
 */
interface Loaded {
  aspect?: number;
  seconds?: number;
}

/*
 * Reads the length of a sound that no check measured.
 */
function SoundLength(props: { src: string; onLength: (seconds: number) => void }) {
  return (
    <audio
      src={props.src}
      preload="metadata"
      onLoadedMetadata={({ currentTarget: { duration } }) => {
        if (Number.isFinite(duration)) props.onLength(duration);
      }}
    />
  );
}

/*
 * One finished file: its picture, its name, its length and where it was delivered. A click opens it
 * on the player and plays it.
 */
function Card(props: {
  file: ResultFile;
  length: number | null;
  open: boolean;
  onOpen: () => void;
  onLoaded: (asset: string, loaded: Loaded) => void;
  register: (element: HTMLElement | null) => void;
}) {
  const { file, length } = props;
  const { asset, record } = file.newest;
  const about = [length === null ? null : lengthText(length), ...platformsOf(file)]
    .filter((text) => text !== null)
    .join(' · ');
  return (
    <li className="ntile">
      <button
        ref={props.open ? props.register : undefined}
        type="button"
        data-testid={`result-${file.id}`}
        aria-current={props.open ? 'true' : undefined}
        aria-label={[file.name, about].filter(Boolean).join(', ')}
        title={file.name}
        onClick={props.onOpen}
      >
        <span className="npic">
          <PartPicture
            part={file.part}
            onAspect={(aspect) => props.onLoaded(asset, { aspect })}
            onLength={(seconds) => props.onLoaded(asset, { seconds })}
          />
          {length === null && record?.type === 'audio' && fileUrl(record) !== null && (
            <SoundLength
              src={fileUrl(record)!}
              onLength={(seconds) => props.onLoaded(asset, { seconds })}
            />
          )}
        </span>
        <span className="nname">{file.name}</span>
        <span className="meta num">{about}</span>
      </button>
    </li>
  );
}

function fileUrl(record: AssetRecord | undefined): string | null {
  return record === undefined || !inSnapshot(record.id) ? null : mediaUrl(record);
}

/*
 * The shown version as a file to keep, and its copies for the platforms.
 */
function Downloads({ file, version }: { file: ResultFile; version: ResultVersion }) {
  return downloadsOf(file, version, (record) => fileUrl(record) !== null).map(
    ({ record, label, name }) => (
      <a key={record.id} className="btn" href={fileUrl(record)!} download={name}>
        {label}
      </a>
    ),
  );
}

/*
 * The way from file to file on a phone, where the cards are far above the player. A button at the
 * end of the list keeps the focus, so a keyboard user can turn back.
 */
function Moves({ control, file }: { control: ResultsControl; file: ResultFile }) {
  const { files, step } = control;
  const at = files.indexOf(file);
  return (
    <div className="rs-moves" role="group" aria-label="Move between the files">
      <button type="button" className="btn" onClick={control.showCard}>
        All files
      </button>
      <span className="meta num">
        {at + 1} of {files.length}
      </span>
      <button type="button" className="btn" aria-disabled={at === 0} onClick={() => step(-1)}>
        Previous
      </button>
      <button
        type="button"
        className="btn"
        aria-disabled={at === files.length - 1}
        onClick={() => step(1)}
      >
        Next
      </button>
    </div>
  );
}

/*
 * The opened file: the player, its versions, the note form, what became of the note, and the notes
 * with their answers.
 */
function OpenFile(
  props: Omit<ResultsViewProps, 'control' | 'text' | 'onNow'> & {
    control: ResultsControl;
    file: ResultFile;
    version: ResultVersion;
    lengthOf: (asset: string) => number | null;
  },
) {
  const { control, file, version, state, assets, run } = props;
  const [active, setActive] = useState<string | null>(null);
  // Where the player stands, per version: a new version or another file starts with no place.
  const [place, setPlace] = useState<Draft & { asset: string }>({
    ...{ asset: version.asset, atS: undefined },
  });
  const pin: Draft = place.asset === version.asset ? place : { atS: undefined };
  const { action, send } = useSendNote(run, props.onSent);
  const notes = resultNotes(state, file);
  const { record, ...standIn } = shownMedia(version.record, version.version, file.versions, assets);
  const measuredS = durationOf(state, version.asset);
  const lengthS = props.lengthOf(version.asset);
  const about = [
    lengthS === null ? null : lengthText(lengthS),
    version === file.newest ? 'newest version' : 'older version',
    ...platformsOf(file),
  ].filter((text) => text !== null);
  const timed = record?.type === 'video' || record?.type === 'audio';
  return (
    <section
      className="rs-open"
      aria-label={file.name}
      ref={(element) => control.registerPanel(element)}
      data-testid="result-open"
    >
      {props.narrow && control.files.length > 1 && <Moves control={control} file={file} />}
      <Player
        key={version.asset}
        run={run}
        record={record}
        before={null}
        version={version.version}
        standIn={standIn}
        measuredS={measuredS}
        compare="single"
        notes={notes}
        active={active}
        draft={pin.region === undefined ? null : pin}
        off={!props.canNote}
        review={control}
        tapPlays
        autoPlay={control.starts}
        onStarted={control.started}
        hint={
          !props.canNote || !timed
            ? null
            : 'Pause where something should change, then write it below.'
        }
        onTime={(seconds, durationS) => {
          // Before the start and after the end, a note is about the whole file.
          const atS = seconds > 0.05 && seconds < durationS - 0.05 ? round2(seconds) : undefined;
          setPlace((now) => {
            if (now.asset !== version.asset) return { asset: version.asset, atS };
            // The playhead settles a frame after a pause; a marked area stays with it.
            const moved = Math.abs((now.atS ?? 0) - (atS ?? 0)) > 0.3;
            if (now.atS === atS || (now.region !== undefined && !moved)) return now;
            return { asset: version.asset, atS };
          });
        }}
        onPin={(draft) => setPlace({ asset: version.asset, ...draft })}
        onActive={setActive}
      />
      <div className="rs-what">
        <h2>{file.name}</h2>
        <span className="meta num">{about.join(' · ')}</span>
      </div>
      <div className="rs-acts">
        {file.versions.length > 1 && (
          <VersionButtons
            versions={file.versions}
            shown={version.version}
            onShow={(next) => control.show(file.id, next)}
          />
        )}
        <Downloads file={file} version={version} />
      </div>
      {control.newer !== null && (
        <div className="rs-newer" role="status">
          <span>
            {control.newer.label} is ready. Your note is about {version.label}.
          </span>
          <button
            type="button"
            className="btn sm"
            onClick={() => control.show(file.id, control.newer!.version)}
          >
            Show {control.newer.label}
          </button>
        </div>
      )}
      {props.canNote && (
        <Composer
          key={file.id}
          draft={pin}
          words={NOTE_WORDS}
          pending={action.pending}
          message={action.message ?? props.offline}
          onFocus={control.pause}
          onText={control.writing}
          onSend={async (text) => {
            const done = await send(version.asset, text, pin);
            if (done) setPlace((now) => ({ asset: now.asset, atS: now.atS }));
            return done;
          }}
        />
      )}
      <AgentLine {...props} />
      {notes.length > 0 && (
        <NoteList
          name={file.name}
          notes={notes}
          active={active}
          onOpen={(entry) => {
            setActive(entry.note.note);
            control.show(file.id, entry.version, entry.note.atS);
          }}
        />
      )}
    </section>
  );
}

/**
 * What the Results view is given.
 */
export interface ResultsViewProps extends AgentLineProps {
  /**
   * What is open.
   */
  control: ResultsControl;
  /**
   * The headline and the line under it.
   */
  text: { headline: string; sub: string };
  /**
   * Every asset record of the project.
   */
  assets: readonly AssetRecord[];
  /**
   * Whether the reader can write notes: not on a shared copy.
   */
  canNote: boolean;
  /**
   * Why a note cannot reach the studio now, or null.
   */
  offline: string | null;
  /**
   * Hears the id of each note the server wrote.
   */
  onSent: (note: string) => void;
  /**
   * True on a phone, where the opened file is below the cards.
   */
  narrow: boolean;
  /**
   * Opens Now.
   */
  onNow: () => void;
}

/**
 * The Results view of a run: one card per finished file, and beside them (below them on a phone) the
 * opened file with its player, versions, downloads and notes, and the form that asks for a change.
 */
export function ResultsView(props: ResultsViewProps) {
  const { control, state, text } = props;
  const { files, file, version } = control;
  // By asset; the log comes first where it holds the size or the length.
  const [loaded, setLoaded] = useState<Readonly<Record<string, Loaded>>>({});
  const onLoaded = useCallback((asset: string, told: Loaded) => {
    setLoaded((all) => ({ ...all, [asset]: { ...all[asset], ...told } }));
  }, []);
  const lengthOf = (asset: string) => durationOf(state, asset) ?? loaded[asset]?.seconds ?? null;
  if (file === null || version === null) {
    return (
      <main className="nview" data-testid="results">
        <div className="empty" data-testid="results-empty">
          <EmptyIcon kind="media" />
          <b>{state.ended ? 'This job finished with no file' : 'No file is finished yet'}</b>
          <button type="button" className="nlink" onClick={props.onNow}>
            {state.ended ? 'See what happened on Now' : 'See the work on Now'}
          </button>
        </div>
        <AgentLine {...props} />
      </main>
    );
  }
  const aspect = tileAspect(
    files.flatMap(({ part, newest }) => part.view?.aspect ?? loaded[newest.asset]?.aspect ?? []),
  );
  const few = files.length <= FEW;
  return (
    <main
      className="nview rs"
      data-few={few ? 'true' : undefined}
      data-wide={aspect > 1.2 ? 'true' : undefined}
      data-testid="results"
    >
      <header className="nhead">
        <div>
          <h1>{text.headline}</h1>
          <p>{text.sub}</p>
        </div>
      </header>
      <div className="rs-cols">
        <ul
          className="ngrid"
          aria-label="Finished files"
          data-testid="results-files"
          style={
            { '--tile-ar': aspect, '--tile': aspect > 1.2 ? '180px' : '132px' } as CSSProperties
          }
        >
          {files.map((entry) => (
            <Card
              key={entry.id}
              file={entry}
              length={lengthOf(entry.newest.asset)}
              open={entry === file}
              onOpen={() => control.open(entry.id)}
              onLoaded={onLoaded}
              register={control.registerCard}
            />
          ))}
        </ul>
        <OpenFile {...props} file={file} version={version} lengthOf={lengthOf} />
      </div>
    </main>
  );
}
