import {
  type PointerEvent,
  type ReactNode,
  Suspense,
  lazy,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { AssetRecord } from '../../../src/core/pure.js';
import { TextFile } from '../centre/TextFile.js';
import { mediaUrl } from '../centre/model.js';
import { SNAPSHOT_MODE } from '../data/mode.js';
import { play, playIfAllowed } from '../shell/media.js';
import { Model3D } from './Model3D.js';
import { editSegments } from './edit-track.js';
import {
  type Draft,
  type Region,
  type ReviewNote,
  dragRegion,
  noteTime,
  pinTime,
  round2,
  timelinePercent,
} from './model.js';
import { type MediaLike, motionMeta } from './motion.js';
import type { CompareMode, ReviewControl } from './useReview.js';
import './review.css';

/*
 * The player of the review room and of Results: one version of a file with the pins of its notes,
 * and the version before it when the room compares them.
 */

// The live motion preview loads only when a motion version is shown.
const MotionFrame = lazy(() => import('./MotionFrame.js'));
// The edit track loads only when an assembled version is shown.
const EditTrack = lazy(() => import('./EditTrack.js'));
// The waveform loads only when a sound is shown.
const Waveform = lazy(() =>
  import('../centre/audio.js').then((module) => ({ default: module.Waveform })),
);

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
 * The media of the shown version, with the version before it for a wipe or side by side, the
 * pins of its notes, and the area a click or a drag pins a note to. The videos play and seek
 * together.
 */
export function Player(props: {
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
  review: Pick<ReviewControl, 'register' | 'seekS' | 'seeked'>;
  /**
   * True when a click plays or pauses, and only a drag marks a place for a note.
   */
  tapPlays?: boolean;
  /**
   * True to start the media once it has loaded; `onStarted` then hears that it was started.
   */
  autoPlay?: boolean;
  onStarted?: () => void;
  /**
   * The line under the player, in place of the one that says how to pin a note.
   */
  hint?: ReactNode;
  /**
   * Hears the playhead in seconds and the length, each time the playhead moves.
   */
  onTime?: (seconds: number, durationS: number) => void;
  onPin: (draft: Draft) => void;
  onActive: (note: string) => void;
}) {
  const { record, before, compare, notes, review } = props;
  const main = useRef<MediaLike | null>(null);
  const other = useRef<MediaLike | null>(null);
  const hit = useRef<HTMLDivElement>(null);
  const from = useRef<{ x: number; y: number } | null>(null);
  const [drag, setDrag] = useState<Region | null>(null);
  const [time, setTime] = useState(0);
  const [mediaS, setMediaS] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const [wipe, setWipe] = useState(50);
  const durationS = mediaS ?? props.measuredS ?? 0;
  const motion = motionMeta(record);
  const isSound = record?.type === 'audio';
  // A video, a sound and a live motion preview have a playhead, so notes pin to a time on them.
  const timed = record?.type === 'video' || isSound || motion !== null;
  // What the pointer can mark a place on: a 3D model takes it to turn, a sound and a text have none.
  const framed = record !== undefined && !['model3d', 'audio', 'text'].includes(record.type);
  const segments = editSegments(record);
  const showBefore = compare !== 'single' && before?.record !== undefined;

  const seek = (seconds: number) => {
    for (const video of [main.current, other.current]) if (video) video.currentTime = seconds;
    setTime(seconds);
    props.onTime?.(seconds, durationS);
  };
  const pause = () => {
    for (const video of [main.current, other.current]) video?.pause();
  };
  const start = () => {
    for (const video of [main.current, other.current]) if (video) play(video);
  };
  const toggle = () => (playing ? pause() : start());
  const pinAt = (region?: Region) => {
    pause();
    const at = timed ? round2(main.current?.currentTime ?? 0) : undefined;
    props.onPin(region === undefined ? { atS: at } : { atS: at, region });
  };

  useEffect(() => {
    review.register({
      pinAtPlayhead: () => pinAt(),
      play: start,
      pause,
      playhead: () => (timed && main.current ? round2(main.current.currentTime) : undefined),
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
    // A browser that lets no page start a sound by itself leaves the file paused at its start.
    if (props.autoPlay === true && main.current) {
      props.onStarted?.();
      playIfAllowed(main.current);
    }
  };
  const timeUpdate = (which: 'main' | 'other', at: number) => {
    if (which !== 'main') return;
    setTime(at);
    props.onTime?.(at, durationS);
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
    if (asset.type === 'text') return <TextFile url={mediaUrl(asset)} />;
    if (asset.type === 'audio') {
      const name = which === 'main' ? 'the shown version' : 'the version before';
      return (
        <Suspense fallback={<span className="meta rv-wait">Loading the sound…</span>}>
          <Waveform
            src={mediaUrl(asset)}
            label={name}
            audioRef={(element) => {
              (which === 'main' ? main : other).current = element;
            }}
            player={{
              onLoaded: (seconds) => loaded(which, seconds),
              onTime: (at) => timeUpdate(which, at),
              onPlaying: (on) => {
                if (which === 'main') setPlaying(on);
              },
              onError: () => {
                if (which === 'main') setFailed(true);
              },
            }}
          />
        </Suspense>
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
    <div className="rv-box" data-type={record?.type} data-testid="review-player">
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
      {framed && !failed && (
        <div
          ref={hit}
          className="rv-hit"
          data-testid="review-hit"
          aria-hidden="true"
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            if (props.off) {
              if (props.tapPlays === true && timed) toggle();
              return;
            }
            from.current = point(event);
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            if (from.current !== null) setDrag(dragRegion(from.current, point(event)));
          }}
          onPointerUp={(event) => {
            const first = from.current;
            if (first === null) return;
            from.current = null;
            setDrag(null);
            const region = dragRegion(first, point(event));
            if (region === null && props.tapPlays === true) {
              if (timed) toggle();
            } else pinAt(region ?? undefined);
          }}
          onPointerCancel={() => {
            from.current = null;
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
      {timed && (
        <div className="rv-controls">
          <button
            type="button"
            className="btn sm"
            disabled={failed}
            aria-label={playing ? 'Pause' : 'Play'}
            onClick={toggle}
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
      {props.hint !== null && (
        <p className="meta rv-hint">
          {props.hint !== undefined
            ? props.hint
            : props.off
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
                : timed
                  ? withKeyHint(
                      isSound
                        ? 'Play the sound and pause where something should change.'
                        : 'Click or tap the video to pin a note at that time; drag to mark a region.',
                      'P pins at the playhead.',
                    )
                  : record?.type === 'model3d'
                    ? withKeyHint(
                        'Drag to turn the model, pinch or scroll to zoom.',
                        'P pins a note on this version.',
                      )
                    : record?.type === 'text'
                      ? withKeyHint('A note on a text is about the whole version.', 'P writes one.')
                      : 'Click the image to pin a note; drag to mark an area.'}
        </p>
      )}
    </div>
  );
}
