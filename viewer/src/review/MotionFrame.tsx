import { type Ref, useEffect, useImperativeHandle, useRef } from 'react';
import type { MediaLike, MotionMeta } from './motion.js';

/**
 * A message the preview frame posts: ready (with the composition), the frame and play state, or
 * an error.
 */
interface FrameMessage {
  mycs: 'motion';
  kind: 'ready' | 'time' | 'error';
  frame?: number;
  playing?: boolean;
  message?: string;
}

/**
 * The live motion preview of a `motion.preview` version: the Remotion Player in a sandboxed
 * frame (`/motion/<run>/<asset>`, served with its own strict policy), driven like a video. The
 * page posts play, pause and seek, and the frame posts its frame back, so the review room's
 * controls, timeline and note pins work the same as on a video. Loaded on demand: none of it is
 * in the page's first scripts.
 */
export default function MotionFrame({
  ref,
  run,
  asset,
  meta,
  title,
  ...handlers
}: {
  ref: Ref<MediaLike | null>;
  run: string;
  asset: string;
  meta: MotionMeta;
  title: string;
  onLoadedMetadata: (durationS: number) => void;
  onTimeUpdate: (seconds: number) => void;
  onPlay: () => void;
  onPause: () => void;
  onError: () => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const at = useRef({ frame: 0, ready: false, playing: false });
  // The latest callbacks, so the message listener is added once.
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });

  const post = (message: Record<string, unknown>) =>
    // The frame has an opaque origin, so no narrower target origin matches it.
    frame.current?.contentWindow?.postMessage({ mycs: 'motion', ...message }, '*');

  const { fps, durationS } = meta;
  useImperativeHandle(ref, () => ({
    get currentTime() {
      return at.current.frame / fps;
    },
    set currentTime(seconds: number) {
      const last = Math.max(0, Math.round(durationS * fps) - 1);
      at.current.frame = Math.min(last, Math.max(0, Math.round(seconds * fps)));
      post({ cmd: 'seek', frame: at.current.frame });
    },
    get readyState() {
      return at.current.ready ? 1 : 0;
    },
    play: () => post({ cmd: 'play' }),
    pause: () => post({ cmd: 'pause' }),
  }));

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      // Only this frame's messages: the source is checked, since its origin is opaque.
      if (event.source !== frame.current?.contentWindow) return;
      const data = event.data as FrameMessage | null;
      if (data?.mycs !== 'motion') return;
      const on = latest.current;
      if (data.kind === 'ready') {
        at.current.ready = true;
        on.onLoadedMetadata(durationS);
      } else if (data.kind === 'time' && typeof data.frame === 'number') {
        at.current.frame = data.frame;
        on.onTimeUpdate(data.frame / fps);
        const playing = data.playing === true;
        if (playing !== at.current.playing) {
          at.current.playing = playing;
          if (playing) on.onPlay();
          else on.onPause();
        }
      } else if (data.kind === 'error') {
        on.onError();
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [fps, durationS]);

  return (
    <iframe
      ref={frame}
      className="rv-motion"
      title={title}
      sandbox="allow-scripts"
      src={`/motion/${encodeURIComponent(run)}/${encodeURIComponent(asset)}`}
      style={{ aspectRatio: `${meta.width} / ${meta.height}` }}
      data-testid="motion-preview"
    />
  );
}
