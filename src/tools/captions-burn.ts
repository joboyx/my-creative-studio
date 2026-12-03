import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import {
  type CaptionLine,
  type CaptionPlan,
  type PixelBox,
  captionPlan,
} from '../core/schema/caption-plan.js';
import {
  type ToolAsset,
  type ToolCheckResult,
  ToolFailure,
  type ToolRun,
  type ToolRunInput,
} from '../core/tools/contract.js';
import { DELIVERABLE_NAME } from '../core/versions.js';
import { drawCaption } from './caption-render.js';
import { encodeVideo, encoderSettings, stepOutput } from './encode.js';
import { makePreview } from './preview.js';
import { probeMedia, runMedia, runMediaBytes } from './ffmpeg.js';
import { parsePosition, placePlan, planChecks } from './captions-make.js';
import { round3, sizeCheck } from './measure.js';
import { socialThresholds } from './profile.js';

/**
 * The mean grey-level difference (0 to 255) between the captioned and the plain clip, inside a
 * line's box at the middle of the line, above which the caption counts as visible. Re-encoding
 * alone differs by about 1; drawn text by tens.
 */
export const VISIBLE_DIFF = 4;

/**
 * The most lines the `captions_visible` check samples, spread over the clip.
 */
const MAX_SAMPLES = 6;

/**
 * One stretch of the caption layer: the image shown from `from` to `to` seconds.
 */
interface Shown {
  file: string;
  from: number;
  to: number;
}

function asset(input: ToolRunInput, name: string): ToolAsset {
  const found = input.assets[name];
  if (found === undefined) throw new Error(`the ${name} input is required`);
  return found;
}

function readPlan(file: ToolAsset, clip: ToolAsset): CaptionPlan {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file.file, 'utf8'));
  } catch {
    raw = undefined;
  }
  const parsed = captionPlan.safeParse(raw);
  if (!parsed.success) {
    throw new ToolFailure(
      `${file.record.id} is not a caption plan: ${raw === undefined ? 'not JSON' : z.prettifyError(parsed.error).replaceAll('\n', ' ')}`,
      'pass the asset_id that mycs run captions.make made for this clip',
    );
  }
  if (parsed.data.clip !== clip.record.id) {
    throw new ToolFailure(
      `the caption plan ${file.record.id} was made for ${parsed.data.clip}, not for ${clip.record.id}`,
      `make a plan for this clip first: mycs run captions.make --clip ${clip.record.id} --transcript <transcript asset_id>`,
    );
  }
  return parsed.data;
}

/**
 * Draws every caption state of the plan to a PNG in `dir` and returns the caption layer as
 * stretches of the clip timeline: per line, the line with its first word highlighted from the
 * line start, then each next word from its start, to the line end; the empty image in the gaps
 * and to the end of the clip.
 */
export function drawLayer(plan: CaptionPlan, dir: string): Shown[] {
  const blank = join(dir, 'blank.png');
  writeFileSync(blank, drawCaption(plan.frame, plan.style, []));
  const shown: Shown[] = [];
  let cursor = 0;
  const lines = [...plan.lines].sort((a, b) => a.start - b.start);
  lines.forEach((line, lineIndex) => {
    if (line.start > cursor) shown.push({ file: blank, from: cursor, to: line.start });
    const texts = line.words.map((word) => word.word);
    // Each word stays lit until the next word starts; the first one from the line start.
    const starts = line.words.map((word, index) =>
      index === 0 ? line.start : Math.min(Math.max(word.start, line.start), line.end),
    );
    starts.forEach((from, wordIndex) => {
      const to = Math.max(from, starts[wordIndex + 1] ?? line.end);
      if (to <= from) return;
      const file = join(dir, `l${lineIndex}w${wordIndex}.png`);
      writeFileSync(file, drawCaption(plan.frame, plan.style, texts, wordIndex, line.breaks));
      shown.push({ file, from: Math.max(from, cursor), to });
    });
    cursor = Math.max(cursor, line.end);
  });
  if (cursor < plan.duration_s) shown.push({ file: blank, from: cursor, to: plan.duration_s });
  return shown.filter((part) => part.to > part.from);
}

/**
 * How long, in seconds, the caption layer runs on past the clip end. The overlay stops at the
 * end of the shorter input (`shortest=1`), so a layer that is longer than the clip makes the clip
 * end the output end, exact to the frame.
 */
const LAYER_TAIL_S = 1;

/**
 * The concat demuxer list of the caption layer: each image with how long it shows, the last one
 * held `LAYER_TAIL_S` past its end. The last image is listed twice, since the demuxer applies a
 * duration only to an entry that has a next.
 */
function concatList(shown: readonly Shown[]): string {
  const quote = (file: string) => `'${file.replaceAll("'", "'\\''")}'`;
  const entries = shown.map(
    ({ file, from, to }, index) =>
      `file ${quote(file)}\nduration ${(to - from + (index === shown.length - 1 ? LAYER_TAIL_S : 0)).toFixed(6)}`,
  );
  const last = shown.at(-1);
  return ['ffconcat version 1.0', ...entries, ...(last ? [`file ${quote(last.file)}`] : [])]
    .join('\n')
    .concat('\n');
}

/**
 * The pixels of a box, inside the frame and on even sizes, for an ffmpeg crop.
 */
function cropOf(box: PixelBox, frame: CaptionPlan['frame']): string {
  const x = Math.max(0, Math.floor(box.x));
  const y = Math.max(0, Math.floor(box.y));
  const w = Math.max(2, Math.min(frame.width - x, Math.ceil(box.width)));
  const h = Math.max(2, Math.min(frame.height - y, Math.ceil(box.height)));
  return `crop=${w}:${h}:${x}:${y}`;
}

/**
 * The grey levels of one area of the frame at `at` seconds of a video.
 */
async function greyArea(file: string, at: number, crop: string): Promise<Buffer> {
  const { stdout } = await runMediaBytes('ffmpeg', [
    '-v',
    'error',
    '-ss',
    at.toFixed(3),
    '-i',
    file,
    '-frames:v',
    '1',
    '-vf',
    `${crop},format=gray`,
    '-f',
    'rawvideo',
    '-',
  ]);
  return stdout;
}

/**
 * The mean grey-level difference between two videos in one area at one time.
 */
export async function areaDifference(
  plain: string,
  captioned: string,
  at: number,
  crop: string,
): Promise<number> {
  const [a, b] = await Promise.all([greyArea(plain, at, crop), greyArea(captioned, at, crop)]);
  let sum = 0;
  for (let index = 0; index < a.length; index++) sum += Math.abs((a[index] ?? 0) - (b[index] ?? 0));
  return a.length === 0 ? 0 : sum / a.length;
}

/**
 * Up to `MAX_SAMPLES` lines spread over the plan.
 */
function sampleLines(lines: readonly CaptionLine[]): CaptionLine[] {
  if (lines.length <= MAX_SAMPLES) return [...lines];
  return Array.from(
    { length: MAX_SAMPLES },
    (_, index) => lines[Math.floor((index * lines.length) / MAX_SAMPLES)],
  ).filter((line): line is CaptionLine => line !== undefined);
}

/**
 * The `captions_visible` check: at the middle of each sampled line, the captioned clip differs
 * from the plain clip inside the line's box by more than `VISIBLE_DIFF`. The value is the
 * smallest difference.
 */
async function visibleCheck(
  plain: string,
  captioned: string,
  plan: CaptionPlan,
): Promise<ToolCheckResult> {
  const samples = sampleLines(plan.lines);
  if (samples.length === 0) {
    return { name: 'captions_visible', verdict: 'not_run', evidence: 'the plan has no lines' };
  }
  const measured = await Promise.all(
    samples.map(async (line) => {
      const at = (line.start + line.end) / 2;
      const diff = await areaDifference(plain, captioned, at, cropOf(line.box, plan.frame));
      return { at: round3(at), diff: round3(diff) };
    }),
  );
  const smallest = Math.min(...measured.map((sample) => sample.diff));
  return {
    name: 'captions_visible',
    metric: 'grey_diff',
    value: smallest,
    threshold: VISIBLE_DIFF,
    verdict: smallest > VISIBLE_DIFF ? 'pass' : 'fail',
    evidence: `mean grey difference in the caption box against the plain clip: ${measured.map((s) => `${s.diff} at ${s.at} s`).join(', ')}`,
  };
}

/**
 * `captions.burn`: draws the caption plan onto its clip and records the result as the next
 * version of `deliverable`. Each caption state (a line with its spoken word highlighted) is drawn
 * with resvg and the bundled font to a transparent PNG of the whole frame. The states and an
 * empty image for the gaps become one image layer through ffmpeg's concat demuxer, with each
 * image's duration taken from the word times, and one `overlay` puts the layer on the clip: one
 * input and one filter for any number of words, with the timing exact to the frame. The video is
 * encoded again as an intermediate (H.264; ProRes 422 in a `.mov` with an H.264 preview for the
 * page with the setting `intermediates: prores`), the audio copied. Checks: duration within one frame of the clip, frame
 * size, captions visible in the line boxes, and the line checks of the plan (`planChecks`), which
 * on the plan itself are information only. `position` moves the plan's captions before they are
 * drawn and checked (see `placePlan`); the position drawn is recorded in the asset settings.
 */
export const captionsBurn: ToolRun = async (input) => {
  const clip = asset(input, 'clip');
  const made = readPlan(asset(input, 'plan'), clip);
  // --position moves the captions of the plan; without it they stay where the plan put them.
  const asked = input.values['position'];
  const plan = asked === undefined ? made : placePlan(made, parsePosition(asked));
  const deliverable = String(input.values['deliverable']);
  if (!DELIVERABLE_NAME.test(deliverable)) {
    throw new ToolFailure(
      `"${deliverable}" is not a deliverable name`,
      'use lowercase letters, digits and -, such as clip-1',
    );
  }
  const limits = socialThresholds(input.settings);
  const info = await probeMedia(clip.file);
  if (info.video === undefined) {
    throw new ToolFailure(`${clip.record.id} has no video stream`, 'pass a video clip as --clip');
  }

  const states = join(input.outDir, 'states');
  mkdirSync(states);
  const list = join(states, 'layer.ffconcat');
  writeFileSync(list, concatList(drawLayer(plan, states)));
  // The captioned version only feeds the delivery: an intermediate (see proresIntermediates).
  const out = stepOutput(input, input.outDir, 'captioned', true);
  // The audio goes through as it is; only PCM into an .mp4 (intermediates turned off mid-run)
  // needs AAC.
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
        ...['-v', 'error', '-y', ...args.input, ...args.decode, '-i', clip.file],
        ...['-f', 'concat', '-safe', '0', '-i', list],
        ...['-filter_complex', `[0:v][1:v]${args.chain}[v]`, '-map', '[v]', '-map', '0:a:0?'],
        ...args.output,
        ...audio,
        ...['-map_metadata', '-1', '-movflags', '+faststart', out],
      ]),
    {
      codec: info.video.codec,
      rotated: info.video.rotation !== undefined,
      intermediate: true,
      /*
       * The caption layer is drawn on the CPU: the decoded frames come to system memory for it.
       * Without `shortest`, the overlay goes on while the layer has frames and adds one past the
       * clip end; the layer runs past the clip (see concatList), so the clip ends the output.
       */
      steps: [{ cpu: 'overlay=0:0:shortest=1' }],
    },
  );

  const result = await probeMedia(out);
  const previewing = makePreview(input, out, result, input.outDir);
  const frame = 1 / info.video.fps;
  const checks: ToolCheckResult[] = [
    {
      name: 'duration',
      metric: 's',
      value: round3(result.duration_s),
      threshold: round3(info.duration_s),
      // A rounding margin of 1 ms on top of one frame.
      verdict: Math.abs(result.duration_s - info.duration_s) <= frame + 0.001 ? 'pass' : 'fail',
      evidence: `the clip is ${round3(info.duration_s)} s; within one frame (${round3(frame)} s)`,
    },
    sizeCheck(result, limits),
    await visibleCheck(clip.file, out, plan),
    // The plan's line checks again, on the version that ships, so a failed one blocks delivery.
    ...planChecks(plan),
  ];
  const preview = await previewing;
  return {
    file: out,
    ...(preview === undefined ? {} : { preview }),
    checks,
    version: deliverable,
    settings: { position: plan.position ?? 'bottom', ...encoderSettings(used) },
  };
};
