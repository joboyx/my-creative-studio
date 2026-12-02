import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { CaptionLine, CaptionPlan, PixelBox } from '../core/schema/caption-plan.js';
import { type Transcript, transcript } from '../core/schema/transcript.js';
import {
  type ToolAsset,
  type ToolCheckResult,
  ToolFailure,
  type ToolRun,
  type ToolRunInput,
} from '../core/tools/contract.js';
import { CAPTION_FONT, drawCaption } from './caption-render.js';
import { probeMedia } from './ffmpeg.js';
import { round3 } from './measure.js';
import { socialThresholds } from './profile.js';

/*
 * The caption look, for a 1080-pixel-wide frame (scaled to the clip width): bold white text with
 * a black outline, the spoken word in yellow, its baseline at 70% of the frame height.
 */
const FONT_SIZE_AT_1080 = 64;
const OUTLINE_AT_1080 = 10;
const BASELINE_Y = 0.7;
const FILL = '#FFFFFF';
const HIGHLIGHT = '#FFD60A';
const OUTLINE = '#000000';

/**
 * A pause between two words of at least this many seconds starts a new line.
 */
const PAUSE_S = 0.6;

/**
 * A gap between two lines shorter than this many seconds is closed (the first line stays up), so
 * the captions do not flicker off and on.
 */
const GAP_FILL_S = 0.3;

/**
 * One word placed on the clip timeline, with the index of its transcript segment.
 */
interface ClipWord {
  start: number;
  end: number;
  word: string;
  segment: number;
}

function asset(input: ToolRunInput, name: string): ToolAsset {
  const found = input.assets[name];
  if (found === undefined) throw new Error(`the ${name} input is required`);
  return found;
}

function readTranscript(file: ToolAsset): Transcript {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file.file, 'utf8'));
  } catch {
    raw = undefined;
  }
  const parsed = transcript.safeParse(raw);
  if (!parsed.success) {
    throw new ToolFailure(
      `${file.record.id} is not a transcript: ${raw === undefined ? 'not JSON' : z.prettifyError(parsed.error).replaceAll('\n', ' ')}`,
      'pass the asset_id that mycs run speech.transcribe made from the source of the clip',
    );
  }
  return parsed.data;
}

/**
 * The clip's stretch of the source in seconds: `--in` and `--out` when given, else the `in` and
 * `out` that `video.cut` recorded in the clip's asset record.
 */
function clipRange(input: ToolRunInput, clip: ToolAsset): { start: number; end: number } {
  const cut = clip.record.made.tool === 'video.cut' ? clip.record.made.settings : undefined;
  const start = input.values['in'] ?? cut?.['in'];
  const end = input.values['out'] ?? cut?.['out'];
  if (typeof start !== 'number' || typeof end !== 'number') {
    throw new ToolFailure(
      `${clip.record.id} was not made by video.cut, so its stretch of the source is not known`,
      'pass --in and --out: the seconds of the source where the clip starts and ends',
    );
  }
  if (!(start >= 0 && start < end)) {
    throw new ToolFailure(
      `--in ${start} and --out ${end} are not a range`,
      'pass --in and --out in seconds of the source, with 0 ≤ in < out',
    );
  }
  return { start, end };
}

/**
 * The words of the transcript whose middle falls inside the clip's stretch of the source, moved
 * to the clip timeline (0 at `range.start`) and kept inside `0`–`duration`.
 */
export function clipWords(
  text: Transcript,
  range: { start: number; end: number },
  duration: number,
): ClipWord[] {
  const clamp = (t: number) => round3(Math.min(Math.max(t - range.start, 0), duration));
  return text.segments.flatMap((segment, index) =>
    segment.words.flatMap((word) => {
      const middle = (word.start + word.end) / 2;
      const spoken = word.word.trim();
      if (spoken === '' || middle < range.start || middle >= range.end) return [];
      return [{ start: clamp(word.start), end: clamp(word.end), word: spoken, segment: index }];
    }),
  );
}

/**
 * Groups words into lines: a new line starts at a new transcript segment, after a pause of
 * `PAUSE_S`; inside such a run, `balanceRun` splits the words into lines of at most `maxChars`
 * characters.
 */
export function breakLines(words: readonly ClipWord[], maxChars: number): ClipWord[][] {
  const runs: ClipWord[][] = [];
  for (const word of words) {
    const run = runs.at(-1);
    const last = run?.at(-1);
    if (run === undefined || last === undefined) runs.push([word]);
    else if (word.segment !== last.segment || word.start - last.end >= PAUSE_S) runs.push([word]);
    else run.push(word);
  }
  return runs.flatMap((run) => balanceRun(run, maxChars));
}

/**
 * Splits a run of words into the fewest lines of at most `maxChars` characters, with lengths as
 * even as possible (least squared distance from the mean), so a sentence does not end in a
 * one-word line that flashes by. A single word longer than `maxChars` gets a line of its own (the
 * chars check then fails).
 */
export function balanceRun(words: readonly ClipWord[], maxChars: number): ClipWord[][] {
  const length = (from: number, to: number) =>
    words
      .slice(from, to)
      .map((word) => word.word)
      .join(' ').length;
  const fits = (from: number, to: number) => to - from === 1 || length(from, to) <= maxChars;
  /*
   * Two passes of the same dynamic programme over the word positions: the first finds the fewest
   * lines, the second the most even split into that many, against their mean length.
   */
  const solve = (target: number | undefined) => {
    const best: { lines: number; cost: number; from: number }[] = [{ lines: 0, cost: 0, from: 0 }];
    for (let to = 1; to <= words.length; to++) {
      let pick = { lines: Infinity, cost: Infinity, from: 0 };
      for (let from = 0; from < to; from++) {
        const before = best[from];
        if (before === undefined || !fits(from, to)) continue;
        const cost = before.cost + (target === undefined ? 0 : (length(from, to) - target) ** 2);
        const lines = before.lines + 1;
        if (lines < pick.lines || (lines === pick.lines && cost < pick.cost)) {
          pick = { lines, cost, from };
        }
      }
      best.push(pick);
    }
    return best;
  };
  const fewest = solve(undefined)[words.length]?.lines ?? 1;
  const best = solve(length(0, words.length) / fewest);
  const lines: ClipWord[][] = [];
  for (let to = words.length; to > 0; to = best[to]?.from ?? 0) {
    lines.unshift(words.slice(best[to]?.from ?? 0, to));
  }
  return lines;
}

/**
 * The on-screen times of each line: from its first word to its last word, held at least `minS`
 * seconds when the next line or the clip end leaves room, and held to the next line when the gap
 * is shorter than `GAP_FILL_S`.
 */
export function timeLines(
  lines: readonly ClipWord[][],
  minS: number,
  duration: number,
): { start: number; end: number }[] {
  return lines.map((line, index) => {
    const start = line[0]?.start ?? 0;
    const next = lines[index + 1]?.[0]?.start ?? duration;
    let end = Math.min(Math.max(line.at(-1)?.end ?? start, start + minS), next, duration);
    if (index < lines.length - 1 && next - end < GAP_FILL_S) end = next;
    return { start, end: round3(end) };
  });
}

function inside(box: PixelBox, zone: PixelBox): boolean {
  return (
    box.x >= zone.x &&
    box.y >= zone.y &&
    box.x + box.width <= zone.x + zone.width &&
    box.y + box.height <= zone.y + zone.height
  );
}

/**
 * The measured checks of a plan: every line inside the clip, on screen long enough, short
 * enough, and drawn inside the safe zone.
 */
export function planChecks(plan: CaptionPlan): ToolCheckResult[] {
  const { lines } = plan;
  const outside = lines.filter(
    (line) => line.start < 0 || line.end > plan.duration_s || line.start >= line.end,
  );
  const shortest = lines.reduce<CaptionLine | undefined>(
    (min, line) => (min === undefined || line.end - line.start < min.end - min.start ? line : min),
    undefined,
  );
  const longest = lines.reduce<CaptionLine | undefined>(
    (max, line) => (max === undefined || line.text.length > max.text.length ? line : max),
    undefined,
  );
  const unsafe = lines.filter((line) => !inside(line.box, plan.safe_zone));
  const shortestS = shortest === undefined ? 0 : round3(shortest.end - shortest.start);
  return [
    {
      name: 'within_clip',
      metric: 'lines',
      value: outside.length,
      threshold: 0,
      verdict: outside.length === 0 ? 'pass' : 'fail',
      evidence:
        outside.length === 0
          ? `${lines.length} lines inside 0–${plan.duration_s} s`
          : `outside 0–${plan.duration_s} s: ${outside.map((l) => `"${l.text}" ${l.start}–${l.end} s`).join(', ')}`,
    },
    {
      name: 'min_on_screen',
      metric: 's',
      value: shortestS,
      threshold: plan.min_on_screen_s,
      // A margin of 1 ms for the rounding of the times.
      verdict: shortestS >= plan.min_on_screen_s - 0.001 ? 'pass' : 'fail',
      evidence: `shortest line "${shortest?.text ?? ''}" at ${shortest?.start ?? 0} s`,
    },
    {
      name: 'chars_per_line',
      metric: 'chars',
      value: longest?.text.length ?? 0,
      threshold: plan.max_chars,
      verdict: (longest?.text.length ?? 0) <= plan.max_chars ? 'pass' : 'fail',
      evidence: `longest line "${longest?.text ?? ''}"`,
    },
    {
      name: 'safe_zone',
      metric: 'lines',
      value: unsafe.length,
      threshold: 0,
      verdict: unsafe.length === 0 ? 'pass' : 'fail',
      evidence:
        unsafe.length === 0
          ? 'every line is drawn inside the safe zone'
          : `drawn outside the safe zone: ${unsafe.map((l) => `"${l.text}" at x ${round3(l.box.x)}, width ${round3(l.box.width)}`).join(', ')}`,
    },
  ];
}

/**
 * `captions.make`: makes a caption plan for a clip from the transcript of its source. The words
 * inside the clip's stretch of the source move to the clip timeline and are grouped into short
 * lines; each line is drawn once with the bundled font to measure where it lands. The plan
 * (JSON, see `captionPlan`) is what `captions.burn` draws. Checks: every line inside the clip,
 * on screen at least `caption_min_s`, at most `caption_max_chars` characters, and inside the
 * safe zone of the `social-9x16` profile.
 */
export const captionsMake: ToolRun = async (input) => {
  const clip = asset(input, 'clip');
  const spoken = readTranscript(asset(input, 'transcript'));
  const range = clipRange(input, clip);
  const info = await probeMedia(clip.file);
  if (info.video === undefined) {
    throw new ToolFailure(
      `${clip.record.id} has no video stream`,
      'pass the asset_id of a video clip as --clip',
    );
  }
  const limits = socialThresholds(input.settings);
  const frame = { width: info.video.width, height: info.video.height };
  const duration = round3(info.duration_s);
  const words = clipWords(spoken, range, duration);
  if (words.length === 0) {
    throw new ToolFailure(
      `the transcript has no words between ${range.start} and ${range.end} s of the source`,
      'pass the transcript of the clip source, or cut a clip where someone speaks',
    );
  }

  const scale = frame.width / 1080;
  const safe = {
    x: round3(frame.width * limits.safe_left),
    y: round3(frame.height * limits.safe_top),
    width: round3(frame.width * (1 - limits.safe_left - limits.safe_right)),
    height: round3(frame.height * (1 - limits.safe_top - limits.safe_bottom)),
  };
  const style = {
    font_family: CAPTION_FONT.family,
    font_weight: CAPTION_FONT.weight,
    font_size: Math.round(FONT_SIZE_AT_1080 * scale),
    fill: FILL,
    highlight: HIGHLIGHT,
    outline: OUTLINE,
    outline_width: Math.round(OUTLINE_AT_1080 * scale),
    // Centred in the safe zone, not the frame, so the line keeps clear of the side buttons.
    centre_x: round3(safe.x + safe.width / 2),
    baseline_y: Math.round(frame.height * BASELINE_Y),
  };
  const grouped = breakLines(words, limits.caption_max_chars);
  const times = timeLines(grouped, limits.caption_min_s, duration);
  const lines: CaptionLine[] = grouped.map((line, index) => {
    const { start, end } = times[index] ?? { start: 0, end: 0 };
    const texts = line.map((word) => word.word);
    const { box } = drawCaption(frame, style, texts);
    // Every line has a word with a letter, so it always draws.
    if (box === undefined) throw new Error(`the caption line "${texts.join(' ')}" drew nothing`);
    return {
      start,
      end,
      text: texts.join(' '),
      words: line.map((word) => ({
        start: Math.max(word.start, start),
        end: Math.min(word.end, end),
        word: word.word,
      })),
      box: {
        x: round3(box.x),
        y: round3(box.y),
        width: round3(box.width),
        height: round3(box.height),
      },
    };
  });
  const plan: CaptionPlan = {
    clip: clip.record.id,
    transcript: asset(input, 'transcript').record.id,
    source_in_s: range.start,
    source_out_s: range.end,
    duration_s: duration,
    frame,
    safe_zone: safe,
    style,
    max_chars: limits.caption_max_chars,
    min_on_screen_s: limits.caption_min_s,
    lines,
  };
  const file = join(input.outDir, 'captions.json');
  writeFileSync(file, `${JSON.stringify(plan, null, 2)}\n`);
  return { file, checks: planChecks(plan) };
};
