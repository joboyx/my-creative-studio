import { useEffect, useRef, useState } from 'react';
import { type BeatsFile, beatsFile } from '../../../src/core/pure.js';
import { useSeen } from '../shell/hooks.js';
import { play } from '../shell/media.js';

/*
 * The audio views of the board: a canvas waveform with play, and a group of stems with play-all,
 * mute and solo. This module loads lazily (React.lazy), so a run with no audio never downloads
 * it. Peaks come from the browser's own decoder (WebAudio), computed once a tile is on screen.
 */

/**
 * The largest file the page decodes for a waveform, in bytes; a longer file plays without one.
 */
const MAX_DECODE_BYTES = 40 * 1024 * 1024;

/**
 * The bars of one waveform: the loudest sample of each slice, 0 to 1.
 */
const BARS = 96;

/**
 * The peaks of a file, by URL, so a tile that renders again does not decode again.
 */
const peaksCache = new Map<string, Promise<number[] | null>>();

/**
 * The peaks of an audio file: the largest absolute sample in each of `BARS` slices, or null
 * when the file is too long to decode or the browser cannot decode it.
 */
function loadPeaks(url: string): Promise<number[] | null> {
  const cached = peaksCache.get(url);
  if (cached !== undefined) return cached;
  const made = (async () => {
    const response = await fetch(url);
    const size = Number(response.headers.get('content-length') ?? 0);
    if (!response.ok || size > MAX_DECODE_BYTES) return null;
    const context = new AudioContext();
    try {
      const audio = await context.decodeAudioData(await response.arrayBuffer());
      const samples = audio.getChannelData(0);
      const slice = Math.max(1, Math.floor(samples.length / BARS));
      const peaks: number[] = [];
      for (let bar = 0; bar < BARS; bar++) {
        let peak = 0;
        const end = Math.min(samples.length, (bar + 1) * slice);
        for (let i = bar * slice; i < end; i++) peak = Math.max(peak, Math.abs(samples[i] ?? 0));
        peaks.push(peak);
      }
      return peaks;
    } finally {
      void context.close();
    }
  })().catch(() => null);
  peaksCache.set(url, made);
  return made;
}

/*
 * The beats file of a beats asset, or null when it does not load or parse.
 */
async function loadBeats(url: string): Promise<BeatsFile | null> {
  try {
    const response = await fetch(url);
    return response.ok ? beatsFile.parse(await response.json()) : null;
  } catch {
    // A missing or broken beats file only hides the ticks.
    return null;
  }
}

/*
 * Draws the bars, the played part in the accent colour, and the beat ticks (downbeats taller).
 */
function draw(
  canvas: HTMLCanvasElement,
  peaks: number[] | null,
  played: number,
  beats: BeatsFile | null,
  duration: number,
): void {
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (width === 0 || height === 0) return;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const g = canvas.getContext('2d');
  if (g === null) return;
  g.scale(ratio, ratio);
  const style = getComputedStyle(canvas);
  const ink = style.getPropertyValue('--ink-3').trim() || '#777';
  const accent = style.getPropertyValue('--accent').trim() || '#6cf';
  const tick = style.getPropertyValue('--warn').trim() || '#fc6';
  const middle = height / 2;
  const bars = peaks ?? Array<number>(BARS).fill(0.04);
  const step = width / bars.length;
  bars.forEach((peak, index) => {
    const half = Math.max(1, peak * (middle - 2));
    g.fillStyle = index / bars.length < played ? accent : ink;
    g.fillRect(index * step, middle - half, Math.max(1, step - 1), half * 2);
  });
  if (beats !== null && duration > 0) {
    const downbeats = new Set(beats.downbeats);
    // Short ticks at the foot for beats, thin lines over the bars for downbeats; when beats sit
    // closer than 4 px only the downbeats show, so the waveform stays readable.
    const everyBeat = width / Math.max(1, beats.beats.length) >= 4;
    g.fillStyle = tick;
    for (const time of beats.beats) {
      const x = Math.round((time / duration) * width);
      if (downbeats.has(time)) {
        g.globalAlpha = 0.55;
        g.fillRect(x, 0, 1, height);
        g.globalAlpha = 1;
        g.fillRect(x, height - 7, 1, 7);
      } else if (everyBeat) {
        g.fillRect(x, height - 4, 1, 4);
      }
    }
  }
}

/**
 * What a larger player that draws its own controls hears of a waveform, as a video tells it.
 */
export interface WaveformPlayer {
  /**
   * The length in seconds, once it is known.
   */
  onLoaded: (seconds: number) => void;
  /**
   * The playhead in seconds, each time it moves.
   */
  onTime: (seconds: number) => void;
  /**
   * Whether it plays.
   */
  onPlaying: (playing: boolean) => void;
  /**
   * The file cannot be played.
   */
  onError: () => void;
}

/**
 * One audio file as a waveform with a play button; a click on the waveform seeks. With a beats
 * URL it draws the beats as ticks. `muted` and `audioRef` let a stem group drive it. In a larger
 * `player`, which has the play button, it loads its length at once.
 */
export function Waveform(props: {
  src: string;
  label: string;
  beatsSrc?: string | undefined;
  muted?: boolean;
  audioRef?: (audio: HTMLAudioElement | null) => void;
  compact?: boolean;
  player?: WaveformPlayer;
}) {
  const { player } = props;
  const [box, seen] = useSeen<HTMLDivElement>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const [peaks, setPeaks] = useState<number[] | null>(null);
  const [beats, setBeats] = useState<BeatsFile | null>(null);
  const [playing, setPlaying] = useState(false);
  const [played, setPlayed] = useState(0);
  const [duration, setDuration] = useState(0);

  useEffect(() => {
    if (!seen) return;
    let live = true;
    void loadPeaks(props.src).then((value) => live && setPeaks(value));
    if (props.beatsSrc !== undefined) {
      void loadBeats(props.beatsSrc).then((value) => live && setBeats(value));
    }
    return () => {
      live = false;
    };
  }, [seen, props.src, props.beatsSrc]);

  useEffect(() => {
    if (canvas.current !== null) {
      draw(canvas.current, peaks, played, beats, duration || (beats?.duration_s ?? 0));
    }
  }, [peaks, played, beats, duration]);

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => {
      const element = audio.current;
      if (element !== null && element.duration > 0)
        setPlayed(element.currentTime / element.duration);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const plays = (on: boolean) => {
    setPlaying(on);
    player?.onPlaying(on);
  };
  const toggle = (event: React.MouseEvent) => {
    event.stopPropagation();
    const element = audio.current;
    if (element === null) return;
    if (element.paused) play(element);
    else element.pause();
  };
  const seek = (event: React.MouseEvent<HTMLCanvasElement>) => {
    const element = audio.current;
    if (element === null || !(element.duration > 0)) return;
    const rect = event.currentTarget.getBoundingClientRect();
    element.currentTime = ((event.clientX - rect.left) / rect.width) * element.duration;
    setPlayed(element.currentTime / element.duration);
  };

  return (
    <div className={`wave${props.compact === true ? ' compact' : ''}`} ref={box}>
      {player === undefined && (
        <button
          type="button"
          className="wplay"
          aria-label={`${playing ? 'Pause' : 'Play'} ${props.label}`}
          aria-pressed={playing}
          onClick={toggle}
        >
          {playing ? '❚❚' : '▶'}
        </button>
      )}
      <canvas
        ref={canvas}
        data-testid="waveform"
        data-peaks={peaks === null ? 'none' : 'drawn'}
        data-beats={beats?.beats.length ?? 0}
        onClick={seek}
        aria-hidden="true"
      />
      <audio
        ref={(element) => {
          audio.current = element;
          props.audioRef?.(element);
        }}
        src={props.src}
        // Not before it is on the page: React hears no event of an element it has not placed yet.
        preload={player !== undefined && seen ? 'metadata' : 'none'}
        aria-label={player === undefined ? undefined : props.label}
        muted={props.muted === true}
        onPlay={() => plays(true)}
        onPause={() => plays(false)}
        onEnded={() => plays(false)}
        onLoadedMetadata={(event) => {
          setDuration(event.currentTarget.duration);
          player?.onLoaded(event.currentTarget.duration);
        }}
        onTimeUpdate={(event) => {
          const { currentTime, duration: length } = event.currentTarget;
          if (length > 0) setPlayed(currentTime / length);
          player?.onTime(currentTime);
        }}
        onError={() => player?.onError()}
      />
    </div>
  );
}

/**
 * One stem of a group: its name and file.
 */
export interface StemView {
  /**
   * The asset id.
   */
  id: string;
  /**
   * The stem name (vocals, drums, bass, other, accompaniment).
   */
  stem: string;
  /**
   * The media URL.
   */
  src: string;
}

/**
 * The stems of one source side by side: play-all starts them together, M mutes a stem, S plays
 * it alone (solo wins over mute).
 */
export function Stems(props: { stems: StemView[] }) {
  const players = useRef(new Map<string, HTMLAudioElement>());
  const [muted, setMuted] = useState<ReadonlySet<string>>(new Set());
  const [solo, setSolo] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const flip = (set: ReadonlySet<string>, id: string) => {
    const next = new Set(set);
    if (!next.delete(id)) next.add(id);
    return next;
  };
  const playAll = (event: React.MouseEvent) => {
    event.stopPropagation();
    const all = [...players.current.values()];
    if (playing) {
      for (const player of all) player.pause();
      setPlaying(false);
      return;
    }
    const at = all[0]?.currentTime ?? 0;
    for (const player of all) {
      player.currentTime = at;
      play(player);
    }
    setPlaying(true);
  };
  return (
    <div className="stems" data-testid="stems">
      <button type="button" className="btn sm" aria-pressed={playing} onClick={playAll}>
        {playing ? 'Pause all' : 'Play all'}
      </button>
      {props.stems.map((stem) => {
        const silent = solo !== null ? solo !== stem.id : muted.has(stem.id);
        return (
          <div className="stem" key={stem.id} data-testid={`stem-${stem.stem}`}>
            <div className="shead">
              <span className="sname">{stem.stem}</span>
              <button
                type="button"
                className="ms"
                aria-label={`Mute ${stem.stem}`}
                aria-pressed={muted.has(stem.id)}
                onClick={(event) => {
                  event.stopPropagation();
                  setMuted((set) => flip(set, stem.id));
                }}
              >
                M
              </button>
              <button
                type="button"
                className="ms"
                aria-label={`Solo ${stem.stem}`}
                aria-pressed={solo === stem.id}
                onClick={(event) => {
                  event.stopPropagation();
                  setSolo((current) => (current === stem.id ? null : stem.id));
                }}
              >
                S
              </button>
            </div>
            <Waveform
              src={stem.src}
              label={stem.stem}
              muted={silent}
              compact
              audioRef={(element) => {
                if (element === null) players.current.delete(stem.id);
                else players.current.set(stem.id, element);
              }}
            />
          </div>
        );
      })}
    </div>
  );
}
