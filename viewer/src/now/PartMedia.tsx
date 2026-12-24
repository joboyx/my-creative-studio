import { AudioLines, Box, File } from 'lucide-react';
import { type CSSProperties, Suspense, lazy, useEffect, useRef, useState } from 'react';
import { mediaUrl, videoUrl } from '../centre/model.js';
import { Model3D } from '../review/Model3D.js';
import { useSeen } from '../shell/hooks.js';
import { queueLoad } from './load-queue.js';
import type { NowPart, PartView, SheetFrame } from './parts.js';

const Waveform = lazy(() =>
  import('../centre/audio.js').then((module) => ({ default: module.Waveform })),
);

/*
 * One frame out of a contact sheet: the sheet is laid out so that only that frame is in the box.
 * The sheet's own size gives the aspect of a frame once it loads.
 */
function Frame(props: {
  sheet: SheetFrame;
  aspect: number | null;
  onAspect: (aspect: number) => void;
}) {
  const { sheet, aspect } = props;
  const { columns, rows, column, row, record } = sheet;
  const [measured, setMeasured] = useState<number | null>(null);
  const style = {
    '--ar': String(measured ?? aspect ?? 1),
    '--cols': columns,
    '--x': `${(-100 * column) / columns}%`,
    '--y': `${(-100 * row) / rows}%`,
  } as CSSProperties;
  return (
    <span className="nframe" style={style}>
      <img
        src={mediaUrl(record)}
        alt=""
        loading="lazy"
        onLoad={({ currentTarget: image }) => {
          const frame = image.naturalWidth / columns / (image.naturalHeight / rows);
          setMeasured(frame);
          props.onAspect(frame);
        }}
      />
    </span>
  );
}

/*
 * Shows a frame from the middle of a video whose length the log does not hold: the first frame
 * is often empty, as in a video that fades in. With a known length its URL names that frame.
 */
function showMiddle(video: HTMLVideoElement, durationS: number | null): void {
  if (durationS === null && Number.isFinite(video.duration)) {
    video.currentTime = video.duration / 2;
  }
}

/**
 * A frame of a video with no contact sheet; the file loads only when the tile can be seen, and a
 * few files at a time.
 */
export function VideoFrame(props: {
  view: Pick<PartView, 'record' | 'durationS'>;
  onAspect: (aspect: number) => void;
  onLength?: ((seconds: number) => void) | undefined;
}) {
  const [ref, seen] = useSeen<HTMLSpanElement>();
  const [turn, setTurn] = useState(false);
  const endLoad = useRef(() => {});
  useEffect(() => {
    if (!seen) return;
    const end = queueLoad(() => setTurn(true));
    endLoad.current = end;
    return end;
  }, [seen]);
  return (
    <span className="nfill" ref={ref}>
      {turn && (
        <video
          src={videoUrl(props.view.record, props.view.durationS)}
          preload="metadata"
          onLoadedMetadata={({ currentTarget: video }) => {
            endLoad.current();
            showMiddle(video, props.view.durationS);
            props.onAspect(video.videoWidth / video.videoHeight);
            if (Number.isFinite(video.duration)) props.onLength?.(video.duration);
          }}
          onError={() => endLoad.current()}
          muted
          playsInline
          tabIndex={-1}
        />
      )}
    </span>
  );
}

/**
 * The still picture of a part for its tile: a frame of a video, the image itself, a still of a
 * 3D model, or an icon for a file that has no picture. Nothing for a part with no file. It tells
 * the aspect of the picture once it loads, and the length of a video, since the log does not hold
 * them for every file.
 */
export function PartPicture(props: {
  part: NowPart;
  onAspect: (aspect: number) => void;
  onLength?: (seconds: number) => void;
}) {
  const { part, onAspect } = props;
  const { view } = part;
  if (view === null) return part.current === null ? null : <File size={20} aria-hidden="true" />;
  const { record, sheet, still } = view;
  if (sheet !== null) {
    return <Frame sheet={sheet} aspect={view.aspect} onAspect={onAspect} />;
  }
  if (record.type === 'image' || still !== null) {
    return (
      <img
        src={mediaUrl(still ?? record)}
        alt=""
        loading="lazy"
        onLoad={({ currentTarget: image }) => onAspect(image.naturalWidth / image.naturalHeight)}
      />
    );
  }
  if (record.type === 'video') {
    return <VideoFrame view={view} onAspect={onAspect} onLength={props.onLength} />;
  }
  return record.type === 'audio' ? (
    <AudioLines size={20} aria-hidden="true" />
  ) : (
    <Box size={20} aria-hidden="true" />
  );
}

/**
 * A sound of a part as a row with a play button.
 */
export function PartSound({ view, label }: { view: PartView; label: string }) {
  return (
    <Suspense fallback={<span className="meta">Loading the sound…</span>}>
      <Waveform src={mediaUrl(view.record)} label={label} compact />
    </Suspense>
  );
}

/**
 * The newest file of a part at full size, to play or look at.
 */
export function PartPlayer({ part }: { part: NowPart }) {
  const { view } = part;
  const [measured, setMeasured] = useState<{ id: string; aspect: number } | null>(null);
  if (view === null) {
    return (
      <div className="nstage none">
        <span className="meta">
          {part.current === null ? part.stateText : 'This file has no picture or sound to show.'}
        </span>
      </div>
    );
  }
  const { record } = view;
  const label = `${part.title}, ${view.output.name}`;
  if (record.type === 'audio') return <PartSound view={view} label={label} />;
  // The log does not hold the size of every file, so the file itself tells it once it loads.
  const loaded = measured?.id === record.id ? measured.aspect : null;
  const style = { '--ar': String(view.aspect ?? loaded ?? 16 / 9) } as CSSProperties;
  const measure = (width: number, height: number) =>
    setMeasured({ id: record.id, aspect: width / height });
  return (
    <div className="nstage" data-type={record.type} style={style} data-testid="now-player">
      {record.type === 'video' && (
        <video
          key={record.id}
          src={videoUrl(record, view.durationS)}
          preload="metadata"
          onLoadedMetadata={({ currentTarget: video }) => {
            showMiddle(video, view.durationS);
            measure(video.videoWidth, video.videoHeight);
          }}
          controls
          playsInline
          aria-label={label}
        />
      )}
      {record.type === 'image' && (
        <img
          src={mediaUrl(record)}
          alt={label}
          onLoad={({ currentTarget: image }) => measure(image.naturalWidth, image.naturalHeight)}
        />
      )}
      {record.type === 'model3d' && <Model3D src={mediaUrl(record)} alt={label} interactive />}
    </div>
  );
}
