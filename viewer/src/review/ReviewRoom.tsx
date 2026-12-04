import './review.css';
import { type PointerEvent, Suspense, lazy, useEffect, useRef, useState } from 'react';
import {
  type AssetRecord,
  type CheckDiff,
  type VersionEntry,
  checkDiff,
  deliveryBlockers,
} from '../../../src/core/pure.js';
import { blockerText } from '../centre/decisions.js';
import { durationOf, mediaUrl } from '../centre/model.js';
import { postNote } from '../data/api.js';
import { SNAPSHOT_MODE } from '../data/mode.js';
import { authorName, stageOfGate } from '../model/run-view.js';
import type { CentreProps } from '../shell/centre-slot.js';
import { TOUCH_ONLY, useAction, useMedia } from '../shell/hooks.js';
import { CheckSummary, EmptyIcon } from '../shell/parts.js';
import {
  CHANGE_TEXT,
  type ReviewNote,
  deliverableNotes,
  dragRegion,
  noteTime,
  pinTime,
  pinnedNotesText,
  reviewDeliverables,
  reviewFocus,
  roundNoteCount,
  timelinePercent,
} from './model.js';
import { editSegments } from './edit-track.js';
import { Model3D } from './Model3D.js';
import { type MediaLike, isMotionPreview, motionMeta, renderAfter } from './motion.js';
import type { CompareMode, ReviewControl } from './useReview.js';

// The live motion preview loads only when a motion version is shown.
const MotionFrame = lazy(() => import('./MotionFrame.js'));
// The edit track loads only when an assembled version is shown.
const EditTrack = lazy(() => import('./EditTrack.js'));

/*
 * What the player shows for an asset: the asset itself, or on a static snapshot the render that
 * follows a motion preview (the snapshot has no server to run the live preview).
 */
function shownMedia(
  record: AssetRecord | undefined,
  version: number,
  versions: readonly VersionEntry[],
  assets: readonly AssetRecord[],
): { record: AssetRecord | undefined; renderedIn?: number; notRendered?: boolean } {
  if (!isMotionPreview(record) || !SNAPSHOT_MODE) return { record };
  const render = renderAfter(versions, version, assets);
  return render === null
    ? { record: undefined, notRendered: true }
    : { record: render.record, renderedIn: render.entry.version };
}

type Region = { x: number; y: number; w: number; h: number };

/**
 * A note being written: where it is pinned.
 */
interface Draft {
  atS: number | undefined;
  endS?: number;
  region?: Region;
}

const STATUS_TEXT = { open: 'waits for an answer', answered: 'answered', addressed: '' } as const;
const STATUS_TONE = { open: 'decide', answered: 'info', addressed: 'ok' } as const;

const COMPARE_LABEL: Record<CompareMode, string> = {
  single: 'One',
  wipe: 'Wipe',
  side: 'Side by side',
};

const round2 = (value: number) => Number(value.toFixed(2));

// A hint line with its key part last; the key part hides on a touch screen (`.keyhint`).
function withKeyHint(text: string, keys: string) {
  return (
    <>
      {text}
      <span className="keyhint"> {keys}</span>
    </>
  );
}

/**
 * A short line of the check diff: how many checks changed in each way.
 */
function diffSummary(diff: CheckDiff): string {
  const counts = new Map<string, number>();
  for (const row of diff.rows) {
    const text = CHANGE_TEXT[row.change].text;
    counts.set(text, (counts.get(text) ?? 0) + 1);
  }
  return [...counts].map(([text, count]) => `${count} ${text}`).join(' · ');
}

/*
 * The media of the shown version, with the version before it for a wipe or side by side, the
 * pins of its notes, and the area a click or a drag pins a note to. The videos play and seek
 * together.
 */
function Player(props: {
  run: string;
  record: AssetRecord | undefined;
  before: { record: AssetRecord | undefined; version: number } | null;
  version: number;
  standIn: { renderedIn?: number; notRendered?: boolean };
  measuredS: number | null;
  compare: CompareMode;
  notes: readonly ReviewNote[];
  active: string | null;
  draft: Draft | null;
  off: boolean;
  review: ReviewControl;
  onPin: (draft: Draft) => void;
  onActive: (note: string) => void;
}) {
  const { record, before, compare, notes, review } = props;
  const main = useRef<MediaLike | null>(null);
  const other = useRef<MediaLike | null>(null);
  const hit = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const [drag, setDrag] = useState<Region | null>(null);
  const [time, setTime] = useState(0);
  const [mediaS, setMediaS] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const [wipe, setWipe] = useState(50);
  const durationS = mediaS ?? props.measuredS ?? 0;
  const motion = motionMeta(record);
  // A video and a live motion preview both have a playhead, so notes pin to a time on both.
  const isVideo = record?.type === 'video' || motion !== null;
  const segments = editSegments(record);
  const showBefore = compare !== 'single' && before?.record !== undefined;

  const seek = (seconds: number) => {
    for (const video of [main.current, other.current]) if (video) video.currentTime = seconds;
    setTime(seconds);
  };
  const pause = () => {
    for (const video of [main.current, other.current]) video?.pause();
  };
  const pinAt = (region?: Region) => {
    pause();
    const at = isVideo ? round2(main.current?.currentTime ?? 0) : undefined;
    props.onPin(region === undefined ? { atS: at } : { atS: at, region });
  };

  useEffect(() => {
    review.register({
      pinAtPlayhead: () => pinAt(),
      playhead: () => (isVideo && main.current ? round2(main.current.currentTime) : undefined),
    });
    return () => review.register(null);
  });

  const point = (event: PointerEvent) => {
    const box = hit.current!.getBoundingClientRect();
    return {
      x: (event.clientX - box.left) / box.width,
      y: (event.clientY - box.top) / box.height,
    };
  };

  const loaded = (which: 'main' | 'other', seconds: number) => {
    if (which !== 'main') return;
    setMediaS(seconds);
    if (review.seekS !== null) {
      seek(review.seekS);
      review.seeked();
    }
  };
  const timeUpdate = (which: 'main' | 'other', at: number) => {
    if (which !== 'main') return;
    setTime(at);
    const peer = other.current;
    if (peer && Math.abs(peer.currentTime - at) > 0.15) peer.currentTime = at;
  };

  const media = (which: 'main' | 'other', asset: AssetRecord | undefined) => {
    if (which === 'main' && props.standIn.notRendered) {
      return (
        <span className="meta rv-wait">
          A live motion preview plays only on the studio page, and this one has no render yet.
        </span>
      );
    }
    if (asset === undefined) return <span className="meta rv-wait">Loading the file…</span>;
    if (asset.type === 'image') {
      return (
        <img src={mediaUrl(asset)} alt={which === 'main' ? 'Shown version' : 'Version before'} />
      );
    }
    if (asset.type === 'model3d') {
      return (
        <Model3D
          src={mediaUrl(asset)}
          alt={which === 'main' ? 'Shown version, 3D model' : 'Version before, 3D model'}
          interactive
          onError={() => which === 'main' && setFailed(true)}
        />
      );
    }
    const meta = motionMeta(asset);
    if (meta !== null) {
      return (
        <Suspense fallback={<span className="meta rv-wait">Loading the live preview…</span>}>
          <MotionFrame
            ref={which === 'main' ? main : other}
            run={props.run}
            asset={asset.id}
            meta={meta}
            title={which === 'main' ? 'Live motion preview' : 'Live motion preview, version before'}
            onLoadedMetadata={(seconds) => loaded(which, seconds)}
            onTimeUpdate={(at) => timeUpdate(which, at)}
            onPlay={() => which === 'main' && setPlaying(true)}
            onPause={() => which === 'main' && setPlaying(false)}
            onError={() => which === 'main' && setFailed(true)}
          />
        </Suspense>
      );
    }
    return (
      <video
        ref={(element) => {
          (which === 'main' ? main : other).current = element;
        }}
        src={`${mediaUrl(asset)}#t=0.001`}
        preload="auto"
        playsInline
        muted={which === 'other'}
        onLoadedMetadata={(event) => loaded(which, event.currentTarget.duration)}
        onTimeUpdate={(event) => timeUpdate(which, event.currentTarget.currentTime)}
        onPlay={() => which === 'main' && setPlaying(true)}
        onPause={() => which === 'main' && setPlaying(false)}
        onEnded={() => which === 'main' && setPlaying(false)}
        onError={() => which === 'main' && setFailed(true)}
      />
    );
  };

  // A seek asked for the version already shown (a click on one of its notes).
  useEffect(() => {
    if (review.seekS === null || main.current === null || main.current.readyState < 1) return;
    seek(review.seekS);
    review.seeked();
  });

  const near = (note: ReviewNote) =>
    note.note.atS !== undefined &&
    time >= note.note.atS - 0.5 &&
    time <= (note.note.endS ?? note.note.atS) + 0.5;
  const pins = notes.filter((note) => note.version === props.version && note.note.region);
  const draftRegion = drag ?? props.draft?.region ?? null;

  const shown = (
    <div className="rv-box" data-testid="review-player">
      {media('main', record)}
      {showBefore && compare === 'wipe' && (
        <div className="rv-wipe" style={{ clipPath: `inset(0 ${100 - wipe}% 0 0)` }}>
          {media('other', before?.record)}
        </div>
      )}
      {pins.map((note) => {
        const region = note.note.region!;
        return (
          <span
            key={note.note.note}
            className={`rv-region${props.active === note.note.note || near(note) ? ' on' : ''}`}
            style={{
              left: `${region.x * 100}%`,
              top: `${region.y * 100}%`,
              width: `${region.w * 100}%`,
              height: `${region.h * 100}%`,
            }}
            aria-hidden="true"
          >
            <b>{note.n}</b>
          </span>
        );
      })}
      {draftRegion !== null && (
        <span
          className="rv-region draft"
          style={{
            left: `${draftRegion.x * 100}%`,
            top: `${draftRegion.y * 100}%`,
            width: `${draftRegion.w * 100}%`,
            height: `${draftRegion.h * 100}%`,
          }}
          aria-hidden="true"
        />
      )}
      {/* A 3D model takes the pointer to turn; its notes pin without a region. */}
      {record !== undefined && !failed && record.type !== 'model3d' && (
        <div
          ref={hit}
          className="rv-hit"
          data-testid="review-hit"
          aria-hidden="true"
          onPointerDown={(event) => {
            if (props.off || event.button !== 0) return;
            start.current = point(event);
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            if (start.current !== null) setDrag(dragRegion(start.current, point(event)));
          }}
          onPointerUp={(event) => {
            const from = start.current;
            if (from === null) return;
            start.current = null;
            setDrag(null);
            pinAt(dragRegion(from, point(event)) ?? undefined);
          }}
          onPointerCancel={() => {
            start.current = null;
            setDrag(null);
          }}
        />
      )}
      {failed && (
        <div className="rv-failed" role="alert">
          <b>This version could not be played.</b>
          <span className="meta">
            {record?.path} did not load. Check that the file is still in the project, then reload.
          </span>
        </div>
      )}
      {compare === 'wipe' && showBefore && <span className="rv-tag left">v{before?.version}</span>}
      {showBefore && <span className="rv-tag">v{props.version}</span>}
    </div>
  );

  return (
    <div className="rv-player">
      <div className={`rv-stage${compare === 'side' && showBefore ? ' side' : ''}`}>
        {compare === 'side' && showBefore && (
          <div className="rv-box before" data-testid="review-before">
            {media('other', before?.record)}
            <span className="rv-tag">v{before?.version}</span>
          </div>
        )}
        {shown}
      </div>
      {compare === 'wipe' && showBefore && (
        <label className="rv-wiper">
          <span className="meta">
            v{before?.version} ◂ wipe ▸ v{props.version}
          </span>
          <input
            type="range"
            min={0}
            max={100}
            value={wipe}
            aria-label="Wipe position"
            onChange={(event) => setWipe(Number(event.target.value))}
          />
        </label>
      )}
      {isVideo && (
        <div className="rv-controls">
          <button
            type="button"
            className="btn sm"
            disabled={failed}
            aria-label={playing ? 'Pause' : 'Play'}
            onClick={() => {
              if (playing) pause();
              else for (const video of [main.current, other.current]) void video?.play();
            }}
          >
            {playing ? 'Pause' : 'Play'}
          </button>
          <span className="meta num rv-clock">
            {pinTime(time)} / {pinTime(durationS)}
          </span>
          <div
            className="rv-tl"
            role="slider"
            tabIndex={0}
            aria-label="Timeline with note pins"
            aria-valuemin={0}
            aria-valuemax={round2(durationS)}
            aria-valuenow={round2(time)}
            aria-valuetext={pinTime(time)}
            data-testid="review-timeline"
            onClick={(event) => {
              const box = event.currentTarget.getBoundingClientRect();
              seek(((event.clientX - box.left) / box.width) * durationS);
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowRight') seek(Math.min(durationS, time + 0.5));
              else if (event.key === 'ArrowLeft') seek(Math.max(0, time - 0.5));
              else return;
              event.preventDefault();
            }}
          >
            <span className="rv-prog" style={{ width: `${timelinePercent(time, durationS)}%` }} />
            {notes
              .filter((note) => note.version === props.version && note.note.atS !== undefined)
              .map((note) => {
                const at = note.note.atS!;
                const left = timelinePercent(at, durationS);
                const width =
                  note.note.endS === undefined
                    ? undefined
                    : timelinePercent(note.note.endS, durationS) - left;
                return (
                  <button
                    key={note.note.note}
                    type="button"
                    className={`rv-mark${props.active === note.note.note ? ' on' : ''}${width === undefined ? '' : ' range'}`}
                    style={{
                      left: `${left}%`,
                      width: width === undefined ? undefined : `${width}%`,
                    }}
                    aria-label={`Note ${note.n} at ${noteTime(note.note)}`}
                    data-testid={`pin-${note.n}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      seek(at);
                      props.onActive(note.note.note);
                    }}
                  >
                    {note.n}
                  </button>
                );
              })}
          </div>
        </div>
      )}
      {segments !== null && (
        <Suspense fallback={null}>
          <EditTrack segments={segments} durationS={durationS} timeS={time} onSeek={seek} />
        </Suspense>
      )}
      <p className="meta rv-hint">
        {props.off
          ? SNAPSHOT_MODE
            ? props.standIn.renderedIn !== undefined
              ? `This snapshot shows the render of this preview, v${props.standIn.renderedIn}. Notes are pinned on the studio page.`
              : 'Read-only snapshot: notes are pinned on the studio page.'
            : 'Notes are off while you replay the run.'
          : motion !== null
            ? withKeyHint(
                'Live preview of the motion code, before render. Click or tap it to pin a note at that time; drag to mark a region.',
                'P pins at the playhead.',
              )
            : isVideo
              ? withKeyHint(
                  'Click or tap the video to pin a note at that time; drag to mark a region.',
                  'P pins at the playhead.',
                )
              : record?.type === 'model3d'
                ? withKeyHint(
                    'Drag to turn the model, pinch or scroll to zoom.',
                    'P pins a note on this version.',
                  )
                : 'Click the image to pin a note; drag to mark an area.'}
      </p>
    </div>
  );
}

/*
 * The note form under the player: where the note is pinned, a time range up to the playhead, and
 * the text. It posts the note as the user.
 */
function Composer(props: {
  draft: Draft;
  playhead: () => number | undefined;
  pending: boolean;
  message: string | null;
  onRange: (endS: number | undefined) => void;
  onSend: (text: string) => Promise<boolean>;
  onCancel: () => void;
}) {
  const { draft } = props;
  const [text, setText] = useState('');
  const field = useRef<HTMLTextAreaElement>(null);
  const touchOnly = useMedia(TOUCH_ONLY);
  useEffect(() => field.current?.focus(), []);
  const where = [
    draft.atS === undefined
      ? null
      : draft.endS === undefined
        ? pinTime(draft.atS)
        : `${pinTime(draft.atS)}–${pinTime(draft.endS)}`,
    draft.region === undefined ? null : 'region',
  ]
    .filter(Boolean)
    .join(' · ');
  const send = async () => {
    if (text.trim() === '') return;
    if (await props.onSend(text.trim())) setText('');
  };
  return (
    <form
      className="rv-compose"
      data-testid="note-form"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <div className="rv-where">
        <b>New note</b>
        <span className="meta num">{where === '' ? 'on the whole version' : `at ${where}`}</span>
        {draft.atS !== undefined && (
          <button
            type="button"
            className="btn sm"
            onClick={() => {
              const end = props.playhead();
              props.onRange(
                draft.endS === undefined && end !== undefined && end > draft.atS! ? end : undefined,
              );
            }}
          >
            {draft.endS === undefined ? 'End the range at the playhead' : 'Pin to one time'}
          </button>
        )}
      </div>
      <textarea
        ref={field}
        aria-label="Note for the agent"
        placeholder={
          touchOnly ? 'What should change here?' : 'What should change here? Ctrl+Enter pins it.'
        }
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            props.onCancel();
          } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            void send();
          }
        }}
      />
      <div className="rv-acts">
        <button
          type="submit"
          className="btn primary"
          disabled={props.pending || text.trim() === ''}
        >
          Pin note
        </button>
        <button type="button" className="btn" onClick={props.onCancel}>
          Cancel
        </button>
        {props.message !== null && (
          <span className="said" role="alert">
            {props.message}
          </span>
        )}
      </div>
    </form>
  );
}

function NoteList(props: {
  name: string;
  notes: readonly ReviewNote[];
  round: number;
  active: string | null;
  onOpen: (note: ReviewNote) => void;
}) {
  return (
    <section className="rv-notes" aria-label="Notes" data-testid="review-notes">
      <div className="rv-nhead">
        <b>Notes</b>
        <span className="meta">
          {props.name} · round {props.round}
        </span>
      </div>
      {props.notes.length === 0 ? (
        <p className="meta">
          No notes on {props.name} yet. Your notes and the agent&apos;s answers show here.
        </p>
      ) : (
        props.notes.map((entry) => {
          const { note } = entry;
          return (
            <article
              key={note.note}
              className={`rv-note${props.active === note.note ? ' on' : ''}`}
              data-testid={`note-${note.note}`}
              data-status={entry.status}
            >
              <div className="rv-nh">
                <button
                  type="button"
                  className="rv-goto"
                  aria-label={`Show note ${entry.n} on v${entry.version} at ${noteTime(note)}`}
                  onClick={() => props.onOpen(entry)}
                >
                  <span className="rv-num">{entry.n}</span>
                  <span className="num">
                    v{entry.version} · {noteTime(note)}
                    {note.region === undefined ? '' : ' · region'}
                  </span>
                </button>
                <span className="chip" data-tone={STATUS_TONE[entry.status]}>
                  {entry.status === 'addressed'
                    ? `addressed in v${note.addressedIn}`
                    : STATUS_TEXT[entry.status]}
                </span>
              </div>
              <p className="rv-text">{note.text}</p>
              {note.answers.map((answer, index) => (
                <p className="rv-ans" key={index} data-testid="note-answer">
                  <span className="meta">{authorName(answer.by)}:</span> {answer.text}
                </p>
              ))}
            </article>
          );
        })
      )}
    </section>
  );
}

/*
 * The round bar while the final gate waits: the round, how many notes this round has, and Send
 * notes, the `notes` answer. The gate bar above holds the gate's other answers.
 */
function RoundBar(props: {
  centre: CentreProps;
  pinned: number;
  saving: boolean;
  onSend: () => void;
}) {
  const { centre, pinned } = props;
  const open = centre.state.openGates.find((gate) => gate.gate === 'final');
  if (open === undefined) return null;
  const off = centre.replaying || centre.answering.pending || (centre.offline ?? null) !== null;
  return (
    <div className="rv-round" data-testid="review-round">
      <span>
        <b>Round {centre.state.reviewRound}</b>{' '}
        <span className="meta">
          · {pinned} {pinned === 1 ? 'note' : 'notes'} pinned ·{' '}
          {pinned === 0
            ? 'pin a note on the video, or answer in the gate bar'
            : 'send them to the agent for the next version'}
        </span>
      </span>
      {SNAPSHOT_MODE ? (
        // A snapshot cannot answer the gate: notes are sent from the studio page.
        <span className="meta" data-testid="review-read-only">
          Read-only snapshot: notes are sent on the studio page.
        </span>
      ) : (
        <span className="rv-acts">
          <button
            type="button"
            className="btn primary"
            disabled={off || props.saving || pinned === 0}
            aria-keyshortcuts="S"
            onClick={props.onSend}
          >
            Send {pinned} {pinned === 1 ? 'note' : 'notes'}{' '}
            <span className="kbd" aria-hidden="true">
              S
            </span>
          </button>
        </span>
      )}
      {centre.answering.message !== null && (
        <span className="said" role="alert">
          {centre.answering.message}
        </span>
      )}
    </div>
  );
}

/**
 * The review room: W5 media mode in the rounds shape. The shown version plays with its note pins
 * on the timeline and in the frame; a click or tap pins a note at that time, a drag pins it to a
 * region; the agent's answers sit under each note; V switches versions; on a wide screen the
 * version before shows as a wipe or side by side. The details pane holds the check diff and the
 * promise against what was delivered.
 */
export function ReviewRoom({ centre, review }: { centre: CentreProps; review: ReviewControl }) {
  const { state, assets, replaying } = centre;
  const noteAction = useAction();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const deliverables = reviewDeliverables(state);
  const focus = reviewFocus(deliverables, review.pick);

  if (focus === null) {
    return (
      <div className="empty" data-testid="review-empty">
        <EmptyIcon kind="review" />
        <b>No version to review yet</b>
        <span>
          The review room opens when the agent records a version (captions.burn or mycs version
          add). Then you pin notes on it here.
        </span>
      </div>
    );
  }
  const { deliverable, version, before } = focus;
  const find = (asset: string) => assets.find((record) => record.id === asset);
  const record = find(version.asset);
  const shown = shownMedia(record, version.version, deliverable.versions, assets);
  const live = motionMeta(record) !== null && shown.record === record;
  const notes = deliverableNotes(state, deliverable.name);
  const diff = checkDiff(state, deliverable.name, version.version);
  const checks = Object.values(state.checks).filter((check) => check.asset === version.asset);
  const blockers = deliveryBlockers(state).filter((check) => check.asset === version.asset);
  const pinned = roundNoteCount(state);
  const otherGate = state.openGates.find(
    (gate) => gate.gate !== 'final' && stageOfGate(gate) === 'W5',
  );
  const run = state.run ?? '';

  const sendNote = (text: string) =>
    noteAction
      .send(() =>
        postNote(run, {
          asset: version.asset,
          text,
          ...(draft?.atS === undefined ? {} : { at_s: draft.atS }),
          ...(draft?.endS === undefined ? {} : { end_s: round2(draft.endS) }),
          ...(draft?.region === undefined ? {} : { region: draft.region }),
        }).then((result) => {
          // Send notes waits until this note's event reaches the page and counts it.
          const note = (result.kind === 'done' ? result.event : null) as {
            data?: { note?: unknown };
          } | null;
          if (typeof note?.data?.note === 'string') review.pinned(note.data.note);
          return result;
        }),
      )
      .then((done) => {
        if (done) setDraft(null);
        return done;
      });

  return (
    <div className="review" data-testid="review-room">
      {otherGate !== undefined && (
        <p className="meta">The {otherGate.gate} gate waits: answer it in the gate bar above.</p>
      )}
      <div className="rv-bar">
        {deliverables.length > 1 && (
          <div className="seg" role="group" aria-label="Deliverable">
            {deliverables.map((entry) => (
              <button
                key={entry.name}
                type="button"
                className={entry.name === deliverable.name ? 'on' : ''}
                aria-pressed={entry.name === deliverable.name}
                onClick={() => {
                  setDraft(null);
                  review.show(entry.name, entry.versions.at(-1)!.version);
                }}
              >
                {entry.name}
              </button>
            ))}
          </div>
        )}
        <div className="seg" role="group" aria-label="Version">
          {deliverable.versions.map((entry) => (
            <button
              key={entry.version}
              type="button"
              className={entry.version === version.version ? 'on' : ''}
              aria-pressed={entry.version === version.version}
              aria-keyshortcuts="V"
              onClick={() => {
                setDraft(null);
                review.show(deliverable.name, entry.version);
              }}
            >
              v{entry.version}
            </button>
          ))}
        </div>
        {!review.narrow && before !== null && (
          <div className="seg" role="group" aria-label="Compare">
            {(['single', 'wipe', 'side'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                className={review.compare === mode ? 'on' : ''}
                aria-pressed={review.compare === mode}
                onClick={() => review.setCompare(mode)}
              >
                {COMPARE_LABEL[mode]}
              </button>
            ))}
          </div>
        )}
        <span className="grow" />
        <span className="meta num">
          {deliverable.name} v{version.version}
          {live ? ' · live preview, not rendered' : ''} · {deliverable.versions.length}{' '}
          {deliverable.versions.length === 1 ? 'version' : 'versions'}
        </span>
      </div>
      <div className="rv-cols">
        <div className="rv-main">
          <Player
            key={`${deliverable.name}-${version.version}`}
            run={run}
            record={shown.record}
            standIn={shown}
            before={
              before === null
                ? null
                : {
                    record: shownMedia(
                      find(before.asset),
                      before.version,
                      deliverable.versions,
                      assets,
                    ).record,
                    version: before.version,
                  }
            }
            version={version.version}
            measuredS={durationOf(state, version.asset)}
            compare={review.compare}
            notes={notes}
            active={active}
            draft={draft}
            off={replaying || SNAPSHOT_MODE}
            review={review}
            onPin={(next) => {
              noteAction.clear();
              setDraft(next);
            }}
            onActive={setActive}
          />
          {draft !== null && !replaying && !SNAPSHOT_MODE && (
            <Composer
              draft={draft}
              playhead={review.playhead}
              pending={noteAction.pending}
              message={noteAction.message}
              onRange={(endS) =>
                setDraft({ ...draft, ...(endS === undefined ? { endS: undefined } : { endS }) })
              }
              onSend={sendNote}
              onCancel={() => setDraft(null)}
            />
          )}
          <div className="rv-checks" data-testid="review-checks">
            {diff === null ? (
              <span className="meta">
                {deliverable.name} v{version.version} is the first version: no check diff yet.
              </span>
            ) : (
              <span className="meta">
                Checks v{diff.from.version} → v{diff.to.version}: {diffSummary(diff)} (details pane)
              </span>
            )}
            <CheckSummary checks={checks} />
            {blockers.length > 0 && (
              <ul className="vblocks" data-tone="risk" aria-label="What blocks it">
                {blockers.map((check) => (
                  <li key={check.id}>{blockerText(check)}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
        {/* The round and its Send sit on top of the notes, where the user pins them. */}
        <div className="rv-side">
          <RoundBar
            centre={centre}
            pinned={pinned}
            saving={review.saving}
            onSend={() => void centre.answer('final', 'notes', pinnedNotesText(pinned))}
          />
          <NoteList
            name={deliverable.name}
            notes={notes}
            round={state.reviewRound}
            active={active}
            onOpen={(entry) => {
              setActive(entry.note.note);
              review.show(deliverable.name, entry.version, entry.note.atS);
            }}
          />
        </div>
      </div>
    </div>
  );
}
