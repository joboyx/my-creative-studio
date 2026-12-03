import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import { type ToolCheckResult, ToolFailure, type ToolRun } from '../core/tools/contract.js';
import { encodeVideo, encoderSettings, stepOutput } from './encode.js';
import { makePreview } from './preview.js';
import { probeMedia, runMedia } from './ffmpeg.js';
import { carriedAudioCheck, notRun, round3 } from './measure.js';

/**
 * One zoom of a screen recording: from `start` to `end` seconds, to a `region` (pixels of the
 * recording: left, top, width, height; the zoom fits it with a 10% margin) or to a point `x`,
 * `y` (such as a cursor position) at `scale`. It eases in and out over `ease` seconds.
 */
export const zoomEntry = z
  .strictObject({
    start: z.number().nonnegative(),
    end: z.number().positive(),
    x: z.number().optional(),
    y: z.number().optional(),
    scale: z.number().min(1).max(8).optional(),
    region: z
      .strictObject({
        x: z.number(),
        y: z.number(),
        w: z.number().positive(),
        h: z.number().positive(),
      })
      .optional(),
    ease: z.number().nonnegative().default(0.5),
  })
  .refine(
    (entry) => entry.region !== undefined || (entry.x !== undefined && entry.y !== undefined),
    {
      message: 'a zoom needs a region, or a point x and y',
    },
  );

/**
 * The zoom list `video.zoom` reads: the zooms in time order, not overlapping.
 */
export const zoomList = z.array(zoomEntry).min(1);

/**
 * A zoom with its target resolved: the centre in pixels, the scale, and the ease.
 */
export interface Zoom {
  start: number;
  end: number;
  cx: number;
  cy: number;
  scale: number;
  ease: number;
  /**
   * The region the zoom must show whole, when it was given as a region.
   */
  region?: { x: number; y: number; w: number; h: number };
}

/**
 * The margin around a region: the zoom shows the region at 90% of the frame.
 */
const REGION_FILL = 0.9;

/**
 * Resolves the zoom list against the frame size: a region becomes its centre and the scale that
 * fits it (unless `scale` is given), a point keeps `scale` (default 2). The ease is at most half
 * of the zoom. Throws a ToolFailure for zooms out of order or overlapping.
 */
export function resolveZooms(
  entries: z.infer<typeof zoomList>,
  frame: { width: number; height: number },
): Zoom[] {
  const zooms = entries.map((entry, index) => {
    if (!(entry.end > entry.start)) {
      throw new ToolFailure(
        `zoom ${index + 1} ends before it starts`,
        'set its end after its start',
      );
    }
    const ease = Math.min(entry.ease, (entry.end - entry.start) / 2);
    if (entry.region !== undefined) {
      const { region } = entry;
      const fits = Math.min(frame.width / region.w, frame.height / region.h) * REGION_FILL;
      return {
        start: entry.start,
        end: entry.end,
        cx: region.x + region.w / 2,
        cy: region.y + region.h / 2,
        scale: entry.scale ?? Math.max(1, fits),
        ease,
        region,
      };
    }
    return {
      start: entry.start,
      end: entry.end,
      cx: entry.x ?? frame.width / 2,
      cy: entry.y ?? frame.height / 2,
      scale: entry.scale ?? 2,
      ease,
    };
  });
  zooms.forEach((zoom, index) => {
    const before = zooms[index - 1];
    if (before !== undefined && zoom.start < before.end) {
      throw new ToolFailure(
        `zoom ${index + 1} starts at ${zoom.start} s, before zoom ${index} ends (${before.end} s)`,
        'put the zooms in time order without overlap',
      );
    }
  });
  return zooms;
}

/**
 * The ffmpeg expression of one zoom's envelope at time `T`: 0 outside the zoom, 1 while it
 * holds, and a smoothstep ease (3p² − 2p³) in and out.
 */
function envelope(zoom: Zoom): string {
  const ease = Math.max(zoom.ease, 0.001);
  const p = `min(clip((T-${zoom.start})/${ease},0,1),clip((${zoom.end}-T)/${ease},0,1))`;
  return `(${p}*${p}*(3-2*${p}))`;
}

/**
 * The four corner expressions of the `perspective` filter (sense source: the source points that
 * map to the output corners) that zoom the frame: the zoom factor and the centre move from the
 * whole frame to each zoom's target along its envelope, and the window stays inside the frame.
 * `T` is the time in seconds of the input frame.
 */
export function zoomCorners(
  zooms: readonly Zoom[],
  frame: { width: number; height: number },
): {
  x0: string;
  y0: string;
  x1: string;
  y1: string;
  x2: string;
  y2: string;
  x3: string;
  y3: string;
} {
  const sum = (term: (zoom: Zoom) => string) => zooms.map(term).join('+');
  const z = `(1+${sum((zoom) => `${round3(zoom.scale - 1)}*${envelope(zoom)}`)})`;
  const cx = `(${frame.width / 2}+${sum((zoom) => `${round3(zoom.cx - frame.width / 2)}*${envelope(zoom)}`)})`;
  const cy = `(${frame.height / 2}+${sum((zoom) => `${round3(zoom.cy - frame.height / 2)}*${envelope(zoom)}`)})`;
  const w = `(${frame.width}/${z})`;
  const h = `(${frame.height}/${z})`;
  const left = `clip(${cx}-${w}/2,0,${frame.width}-${w})`;
  const top = `clip(${cy}-${h}/2,0,${frame.height}-${h})`;
  return {
    x0: left,
    y0: top,
    x1: `${left}+${w}`,
    y1: top,
    x2: left,
    y2: `${top}+${h}`,
    x3: `${left}+${w}`,
    y3: `${top}+${h}`,
  };
}

/**
 * Whether a zoom shows its whole region at full zoom: the window, kept inside the frame, covers
 * the region.
 */
export function regionShown(zoom: Zoom, frame: { width: number; height: number }): boolean {
  if (zoom.region === undefined) return true;
  const w = frame.width / zoom.scale;
  const h = frame.height / zoom.scale;
  const left = Math.min(Math.max(zoom.cx - w / 2, 0), frame.width - w);
  const top = Math.min(Math.max(zoom.cy - h / 2, 0), frame.height - h);
  const { region } = zoom;
  return (
    region.x >= left - 0.5 &&
    region.y >= top - 0.5 &&
    region.x + region.w <= left + w + 0.5 &&
    region.y + region.h <= top + h + 0.5
  );
}

/**
 * `video.zoom`: zooms a screen recording to regions or points from a zoom list (a JSON file,
 * `--zooms`), each eased in and out with a smoothstep, at the recording's own size and frame
 * rate. The `perspective` filter samples the source between pixels (bicubic), so a slow zoom does
 * not jitter. The list is recorded in the asset's settings. Checks: duration within one frame of
 * the source, the same size, `zoom_targets` (every region zoom shows its whole region) and audio.
 */
export const videoZoom: ToolRun = async (input) => {
  const source = input.assets['source'];
  if (source === undefined) throw new Error('the source input is required');
  const path = resolve(String(input.values['zooms']));
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new ToolFailure(
      `cannot read the zoom list ${path}: ${error instanceof Error ? error.message : String(error)}`,
      'pass --zooms <file.json>: a JSON array of {start, end, region {x, y, w, h}} or {start, end, x, y, scale}',
    );
  }
  const parsed = zoomList.safeParse(raw);
  if (!parsed.success) {
    throw new ToolFailure(
      `the zoom list does not match its shape: ${z.prettifyError(parsed.error).replaceAll('\n', ' ')}`,
      'each zoom is {start, end, region {x, y, w, h}} or {start, end, x, y, scale}, with an optional ease in seconds',
    );
  }
  const info = await probeMedia(source.file);
  if (info.video === undefined) {
    throw new ToolFailure('the source has no video stream', 'pass a video asset as --source');
  }
  const frame = { width: info.video.width, height: info.video.height };
  const zooms = resolveZooms(parsed.data, frame);
  const corners = zoomCorners(zooms, frame);
  const fps = info.video.fps;
  // `in` is the input frame number; T is its time in seconds.
  const withTime = (expression: string) => expression.replaceAll('T', `(in/${round3(fps)})`);
  const options = Object.entries(corners)
    .map(([name, expression]) => `${name}='${withTime(expression)}'`)
    .join(':');
  // The zoomed recording feeds captions or the delivery: an intermediate (see proresIntermediates).
  const out = stepOutput(input, input.outDir, 'zoomed', true);
  const audio =
    out.endsWith('.mp4') && info.audio !== undefined && info.audio.codec.startsWith('pcm_')
      ? ['-c:a', 'aac', '-b:a', '192k', '-ar', '48000']
      : ['-c:a', 'copy'];
  const used = await encodeVideo(
    input,
    'auto',
    { crf: 18 },
    (args) =>
      runMedia('ffmpeg', [
        ...['-v', 'error', '-y', ...args.input, ...args.decode, '-i', source.file],
        ...['-map', '0:v:0', '-map', '0:a:0?', '-vf', args.chain, ...args.output],
        ...audio,
        ...['-map_metadata', '-1', '-movflags', '+faststart', out],
      ]),
    {
      codec: info.video.codec,
      rotated: info.video.rotation !== undefined,
      intermediate: true,
      // The perspective zoom is a CPU filter: the frames come to system memory for it.
      steps: [
        { cpu: `perspective=${options}:interpolation=cubic:sense=source:eval=frame` },
        { cpu: 'setsar=1', gpu: 'setsar=1' },
      ],
    },
  );
  const made = await probeMedia(out);
  const preview = await makePreview(input, out, made, input.outDir);
  const shown = zooms.filter((zoom) => regionShown(zoom, frame)).length;
  const step = 1 / fps;
  const checks: ToolCheckResult[] = [
    {
      name: 'duration',
      metric: 's',
      value: round3(made.duration_s),
      threshold: round3(info.duration_s),
      verdict: Math.abs(made.duration_s - info.duration_s) <= step + 0.001 ? 'pass' : 'fail',
    },
    made.video === undefined
      ? notRun('size', 'no video stream')
      : {
          name: 'size',
          metric: 'pixels',
          value: `${made.video.width}x${made.video.height}`,
          threshold: `${frame.width}x${frame.height}`,
          verdict:
            made.video.width === frame.width && made.video.height === frame.height
              ? 'pass'
              : 'fail',
        },
    {
      name: 'zoom_targets',
      metric: 'zooms',
      value: shown,
      threshold: zooms.length,
      verdict: shown === zooms.length ? 'pass' : 'fail',
      evidence: `${shown} of ${zooms.length} zooms show their whole region (a point zoom always does)`,
    },
    carriedAudioCheck(info, made),
  ];
  return {
    file: out,
    ...(preview === undefined ? {} : { preview }),
    checks,
    settings: { zooms, ...encoderSettings(used) },
  };
};
