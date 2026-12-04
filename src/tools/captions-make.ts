import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import {
  CAPTION_POSITIONS,
  type CaptionLine,
  type CaptionPlan,
  type CaptionPosition,
  type CaptionStyle,
  type PixelBox,
} from '../core/schema/caption-plan.js';
import { type Transcript, transcript } from '../core/schema/transcript.js';
import {
  type ToolAsset,
  type ToolCheckResult,
  ToolFailure,
  type ToolRun,
  type ToolRunInput,
} from '../core/tools/contract.js';
import { CAPTION_FONT, type Frame, captionBox, captionRows } from './caption-render.js';
import { probeMedia } from './ffmpeg.js';
import { round3 } from './measure.js';
import { socialThresholds } from './profile.js';

/*
 * The caption look: bold white text with a black outline (0.14 em), the spoken word in dark text
 * on a yellow pill, the baseline at 70% of the frame height (the `bottom` position; see
 * `placePlan` for the others). The font size makes the widest line
 * of the plan fill 92% of the safe width, from 56 to 96 pixels on a 1080-pixel-wide frame (scaled
 * to the clip width); a word too long for the safe zone at 56 pixels fails the safe-zone check.
 */
const FONT_FILL = 0.92;
const FONT_MIN_AT_1080 = 56;
const FONT_MAX_AT_1080 = 96;
const OUTLINE_EM = 0.14;
const BASELINE_Y = 0.7;
const FILL = '#FFFFFF';
const HIGHLIGHT = '#FFD60A';
const HIGHLIGHT_TEXT = '#111111';
const OUTLINE = '#000000';

/**
 * The pixel area a caption covers in any of its states: plain, and with the pill on each word
 * (the pill reaches past the outline at the ends of a row).
 */
function lineBox(
  frame: Frame,
  style: CaptionStyle,
  words: readonly string[],
  breaks: readonly number[],
): PixelBox {
  const boxes = [undefined, ...words.keys()]
    .map((highlight) => captionBox(frame, style, words, highlight, breaks))
    .filter((box): box is PixelBox => box !== undefined);
  // Every line has a word with a letter, so it always draws.
  if (boxes.length === 0) throw new Error(`the caption line "${words.join(' ')}" drew nothing`);
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map((box) => box.x + box.width));
  const bottom = Math.max(...boxes.map((box) => box.y + box.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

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
 * Whether `next` follows `last` in the same run of speech: no pause of `PAUSE_S` or more between
 * them, and the same transcript segment or a segment that starts inside a sentence (speech-to-text
 * can end a segment mid-sentence, "… rarely true. Bridges" / "fall because …", and a run break
 * there would cut the sentence across captions).
 */
function sameRun(last: ClipWord, next: ClipWord): boolean {
  return (
    next.start - last.end < PAUSE_S && (next.segment === last.segment || breakRank(last.word) < 2)
  );
}

/**
 * Groups words into lines: a new line starts at a new transcript segment, after a pause of
 * `PAUSE_S`; inside such a run, `balanceRun` splits the words into lines of at most `maxChars`
 * characters that stay on screen at least `minS` seconds where the speech allows it (a run's
 * last line can stay up until the next run starts, or to the clip end at `duration`). A line
 * that still shows for less than `minS` joins a neighbour or takes words from it (see
 * `fixShortLines`).
 */
export function breakLines(
  words: readonly ClipWord[],
  maxChars: number,
  minS: number,
  duration: number,
): PlannedLine[] {
  const runs: ClipWord[][] = [];
  for (const word of words) {
    const run = runs.at(-1);
    const last = run?.at(-1);
    if (run === undefined || last === undefined || !sameRun(last, word)) runs.push([word]);
    else run.push(word);
  }
  const lines = runs.flatMap((run, index) =>
    balanceRun(run, maxChars, minS, runs[index + 1]?.[0]?.start ?? duration),
  );
  const fixed = fixShortLines(
    lines.map((line) => ({ words: line, breaks: [] })),
    maxChars,
    minS,
    duration,
  );
  return avoidWeakEnds(
    splitSentenceEnds(fixed, maxChars, minS, duration),
    maxChars,
    minS,
    duration,
  );
}

/**
 * The number of sentence ends inside captions, before their last word, in a plan: each one shows
 * the end of one sentence and the start of the next on screen together ("year. And here").
 */
function sentenceEndsInside(plan: readonly PlannedLine[]): number {
  return plan.reduce(
    (count, line) =>
      count + line.words.slice(0, -1).filter((word) => breakRank(word.word) === 2).length,
    0,
  );
}

/**
 * Moves the words around a sentence end inside a caption, so the caption ends with the sentence.
 * Fast speech can leave no split into one-row lines that all show `minS` seconds, and the line
 * split then keeps a sentence end inside a line (`balanceRun`); a caption of two rows can often
 * hold the words instead. For each such caption it tries, in order: a split into two captions at
 * the sentence end; the words after it joined to the caption after; the words before it joined
 * to the caption before; both. A join crosses only a caption break inside one run of speech
 * (`sameRun`). A move counts only when every caption it changes fits two rows of `maxChars` and
 * shows `minS`, and the plan has fewer sentence ends inside captions after it.
 */
function splitSentenceEnds(
  lines: readonly PlannedLine[],
  maxChars: number,
  minS: number,
  duration: number,
): PlannedLine[] {
  const meets = (plan: readonly PlannedLine[], from: number, to: number) => {
    const seconds = timeLines(
      plan.map((line) => line.words),
      minS,
      duration,
    ).map(({ start, end }) => end - start);
    for (let at = Math.max(0, from); at <= Math.min(to, plan.length - 1); at++) {
      if ((seconds[at] ?? 0) < minS - 0.001) return false;
    }
    return true;
  };

  let plan = [...lines];
  for (let index = 0; index < plan.length; index++) {
    const line = plan[index]!;
    // The word index just after the first sentence end inside this caption.
    const cut = line.words.slice(0, -1).findIndex((word) => breakRank(word.word) === 2) + 1;
    if (cut === 0) continue;
    const head = line.words.slice(0, cut);
    const tail = line.words.slice(cut);
    const previous = plan[index - 1];
    const next = plan[index + 1];
    const toPrevious =
      previous !== undefined && sameRun(previous.words.at(-1)!, head[0]!)
        ? asRows([...previous.words, ...head], maxChars)
        : undefined;
    const toNext =
      next !== undefined && sameRun(tail.at(-1)!, next.words[0]!)
        ? asRows([...tail, ...next.words], maxChars)
        : undefined;
    const alone = (words: ClipWord[]) => asRows(words, maxChars);
    const keep = (line: PlannedLine | undefined) => (line === undefined ? [] : [line]);
    // Each candidate replaces this caption and its neighbours, from `start` to `end`.
    const start = previous === undefined ? index : index - 1;
    const end = next === undefined ? index : index + 1;
    const candidates: (PlannedLine | undefined)[][] = [
      [...keep(previous), alone(head), alone(tail), ...keep(next)],
      [...keep(previous), alone(head), toNext],
      [toPrevious, alone(tail), ...keep(next)],
      [toPrevious, toNext],
    ];
    const count = sentenceEndsInside(plan);
    for (const middle of candidates) {
      if (middle.some((part) => part === undefined)) continue;
      const candidate = [
        ...plan.slice(0, start),
        ...(middle as PlannedLine[]),
        ...plan.slice(end + 1),
      ];
      if (
        sentenceEndsInside(candidate) < count &&
        meets(candidate, start - 1, start + middle.length - 1)
      ) {
        plan = candidate;
        // The changed captions may hold another sentence end; look at them again.
        index = Math.max(-1, start - 2);
        break;
      }
    }
  }
  return plan;
}

/*
 * Articles, prepositions and conjunctions: a caption row that ends on one reads as cut off
 * ("was the / wind"), so the line breaker moves one word across the row break when it can.
 */
const WEAK_WORDS = new Set([
  'a',
  'an',
  'the',
  'of',
  'to',
  'in',
  'on',
  'at',
  'by',
  'for',
  'from',
  'with',
  'into',
  'onto',
  'about',
  'as',
  'than',
  'and',
  'or',
  'but',
  'nor',
  'so',
  'yet',
  'if',
  'because',
]);

/**
 * Whether a caption row may not end on this word: an article, preposition or conjunction with
 * no punctuation after it (`the,` ends a clause and may end a row).
 */
export function isWeakEnd(word: string): boolean {
  return WEAK_WORDS.has(word.toLowerCase());
}

/**
 * Moves one word across each row break that falls after an article, preposition or conjunction
 * (`isWeakEnd`): the weak word moves down to the next row, else the next row's first word moves
 * up, whichever leaves a row end that is not weak. A break inside a caption moves freely; a break
 * between two captions moves only inside one run of speech (`sameRun`), so no word shows after a
 * pause it was spoken before. A move counts only when every row still fits `maxChars`, each
 * caption keeps at most two rows, and neither caption shows for less than `minS` (or less than it
 * did, when it was already short).
 */
function avoidWeakEnds(
  lines: readonly PlannedLine[],
  maxChars: number,
  minS: number,
  duration: number,
): PlannedLine[] {
  const shown = (plan: readonly PlannedLine[]) =>
    timeLines(
      plan.map((line) => line.words),
      minS,
      duration,
    ).map(({ start, end }) => end - start);
  const rowsFit = (line: PlannedLine) =>
    line.breaks.length <= 1 &&
    captionRows(line.words, line.breaks).every((row) => joinText(row).length <= maxChars);
  const lastWord = (words: readonly ClipWord[]) => words.at(-1)?.word ?? '';

  let plan = [...lines];
  for (let index = 0; index < plan.length; index++) {
    const line = plan[index];
    if (line === undefined) continue;
    // The break inside a two-row caption: shift it by one word.
    const split = line.breaks[0];
    if (split !== undefined && isWeakEnd(lastWord(line.words.slice(0, split)))) {
      const shifted = [split - 1, split + 1]
        .filter((at) => at > 0 && at < line.words.length)
        .map((at) => ({ words: line.words, breaks: [at] }))
        .find(
          (candidate) =>
            rowsFit(candidate) &&
            !isWeakEnd(lastWord(candidate.words.slice(0, candidate.breaks[0]))),
        );
      if (shifted !== undefined) plan[index] = shifted;
    }
    // The break between this caption and the next one in the same run of speech.
    const current = plan[index];
    const next = plan[index + 1];
    const end = current?.words.at(-1);
    const start = next?.words[0];
    if (current === undefined || next === undefined || end === undefined || start === undefined) {
      continue;
    }
    if (!isWeakEnd(end.word) || !sameRun(end, start)) continue;
    const words = [...current.words, ...next.words];
    const before = shown(plan);
    const floor = (at: number) => Math.min(minS - 0.001, before[at] ?? 0);
    for (const cut of [current.words.length - 1, current.words.length + 1]) {
      if (cut <= 0 || cut >= words.length || isWeakEnd(words[cut - 1]?.word ?? '')) continue;
      const top = asRows(words.slice(0, cut), maxChars);
      const bottom = asRows(words.slice(cut), maxChars);
      if (top === undefined || bottom === undefined) continue;
      const candidate = [...plan.slice(0, index), top, bottom, ...plan.slice(index + 2)];
      const after = shown(candidate);
      if ((after[index] ?? 0) >= floor(index) && (after[index + 1] ?? 0) >= floor(index + 1)) {
        plan = candidate;
        // The new rows of this caption get the inside-break check again.
        index--;
        break;
      }
    }
  }
  return plan;
}

/**
 * One caption of the plan: its words, and the indices of the words that start a new row.
 */
export interface PlannedLine {
  /**
   * The words, in spoken order.
   */
  words: ClipWord[];
  /**
   * The word indices where a new row starts: empty for one row.
   */
  breaks: number[];
}

function joinText(words: readonly ClipWord[]): string {
  return words.map((word) => word.word).join(' ');
}

/**
 * How good a break after `word` is for a reader: 2 after a sentence end (`.`, `!`, `?`, `…`), 1
 * after a clause end (`,`, `;`, `:`, a dash), 0 inside a clause. A closing quote or bracket after
 * the mark does not change it.
 */
export function breakRank(word: string): 0 | 1 | 2 {
  const bare = word.replace(/["'”’)\]]+$/u, '');
  if (/[.!?…]$/u.test(bare)) return 2;
  if (/[,;:—–]$/u.test(bare)) return 1;
  return 0;
}

/**
 * The rows of `words` as one caption: one row when they fit in `maxChars` characters, else two
 * rows of at most `maxChars`, broken after a sentence end when one fits, else after a clause end,
 * else anywhere; the most even split of the best kind. Undefined when two rows cannot hold them.
 */
function asRows(words: ClipWord[], maxChars: number): PlannedLine | undefined {
  if (joinText(words).length <= maxChars) return { words, breaks: [] };
  let best: { at: number; rank: number; spread: number } | undefined;
  for (let at = 1; at < words.length; at++) {
    const top = joinText(words.slice(0, at)).length;
    const bottom = joinText(words.slice(at)).length;
    if (top > maxChars || bottom > maxChars) continue;
    const spread = Math.abs(top - bottom);
    const rank = breakRank(words[at - 1]?.word ?? '');
    if (best === undefined || rank > best.rank || (rank === best.rank && spread < best.spread)) {
      best = { at, rank, spread };
    }
  }
  return best === undefined ? undefined : { words, breaks: [best.at] };
}

/**
 * Fixes each line that shows for less than `minS` seconds (see `timeLines`). Fast speech can
 * leave no split of a sentence into one-row lines that all show `minS` (two lines need twice
 * `minS` before the next one starts). The fixes, in order:
 *
 * 1. The line joins the caption before it, else the caption after it, as one row when the words
 *    fit `maxChars` characters, else as two rows. A neighbour in the same run of speech comes
 *    first, then one across a pause or a new segment; in each, a join that does not put the end
 *    of one sentence and the start of the next in one caption comes first.
 * 2. Words move across the boundary with the caption before it, else the one after it, so both
 *    captions show `minS` and each fits two rows.
 *
 * A fix counts only when every caption it makes shows `minS`. When none does, the first join
 * that fits two rows is taken anyway: the longer caption is then fixed in turn. A line with no
 * neighbour left to take (a line alone at the clip start or end, cut short by the clip) stays
 * short.
 */
function fixShortLines(
  lines: readonly PlannedLine[],
  maxChars: number,
  minS: number,
  duration: number,
): PlannedLine[] {
  const shown = (plan: readonly PlannedLine[]) =>
    timeLines(
      plan.map((line) => line.words),
      minS,
      duration,
    ).map(({ start, end }) => end - start);
  // A margin of 1 ms for the rounding of the times, as in the min_on_screen check.
  const meets = (plan: readonly PlannedLine[], indices: readonly number[]) => {
    const seconds = shown(plan);
    return indices.every((index) => (seconds[index] ?? 0) >= minS - 0.001);
  };
  /*
   * The plan with the captions at `at` and `at + 1` joined, the index of the joined caption, and
   * whether the two follow each other in the same run of speech.
   */
  const join = (plan: readonly PlannedLine[], at: number) => {
    const first = plan[at];
    const second = plan[at + 1];
    if (first === undefined || second === undefined) return undefined;
    const joined = asRows([...first.words, ...second.words], maxChars);
    if (joined === undefined) return undefined;
    const last = first.words.at(-1);
    const next = second.words[0];
    return {
      plan: [...plan.slice(0, at), joined, ...plan.slice(at + 2)],
      touched: [at],
      inRun: last !== undefined && next !== undefined && sameRun(last, next),
      // The joined caption would show the end of one sentence and the start of the next.
      crosses: last !== undefined && breakRank(last.word) === 2,
    };
  };
  // A join in the same run of speech first, then one that keeps whole sentences apart.
  const joinOrder = (fix: { inRun: boolean; crosses: boolean }) =>
    (fix.inRun ? 0 : 2) + (fix.crosses ? 1 : 0);
  /*
   * The plan with the words of the captions at `at` and `at + 1` split anew, at the boundary
   * where both show `minS` and the shorter one shows longest; undefined when no boundary does.
   */
  const move = (plan: readonly PlannedLine[], at: number) => {
    const first = plan[at];
    const second = plan[at + 1];
    if (first === undefined || second === undefined) return undefined;
    const words = [...first.words, ...second.words];
    let best: { plan: PlannedLine[]; touched: number[]; shortest: number } | undefined;
    for (let split = 1; split < words.length; split++) {
      const top = asRows(words.slice(0, split), maxChars);
      const bottom = asRows(words.slice(split), maxChars);
      if (top === undefined || bottom === undefined) continue;
      const candidate = [...plan.slice(0, at), top, bottom, ...plan.slice(at + 2)];
      const seconds = shown(candidate);
      const shortest = Math.min(seconds[at] ?? 0, seconds[at + 1] ?? 0);
      if (shortest >= minS - 0.001 && (best === undefined || shortest > best.shortest)) {
        best = { plan: candidate, touched: [at, at + 1], shortest };
      }
    }
    return best;
  };

  let plan = [...lines];
  for (let index = 0; index < plan.length;) {
    if (meets(plan, [index])) {
      index++;
      continue;
    }
    const before = join(plan, index - 1);
    const after = join(plan, index);
    // Array sort is stable: at the same order, the caption before comes first.
    const joins = [before, after]
      .filter((fix) => fix !== undefined)
      .sort((a, b) => joinOrder(a) - joinOrder(b));
    const fixes = [...joins, move(plan, index - 1), move(plan, index)].filter(
      (fix) => fix !== undefined,
    );
    const fix = fixes.find((candidate) => meets(candidate.plan, candidate.touched)) ?? joins[0];
    if (fix === undefined) {
      index++;
    } else {
      plan = fix.plan;
      // The fix can leave the caption before this one fixable, or the joined caption short.
      index = Math.max(0, index - 1);
    }
  }
  return plan;
}

/*
 * The weight of one second that a line falls short of the minimum on-screen time, against the
 * squared character distance from the mean line length: a short line costs more than any uneven
 * split.
 */
const SHORT_WEIGHT = 10_000;

/*
 * The costs of where a line breaks, on the same scale (squared characters from the mean): a break
 * inside a clause, a break after a clause end (a break after a sentence end costs nothing), a
 * sentence end inside a line, and one line more than the fewest.
 */
const PLAIN_BREAK_COST = 100;
const CLAUSE_BREAK_COST = 40;
const SENTENCE_INSIDE_COST = 600;
const EXTRA_LINE_COST = 200;

/**
 * Splits a run of words into lines of at most `maxChars` characters: the fewest lines, or one
 * more when that lets every line hold whole sentences. Among the splits it picks, in order of
 * weight, the one whose lines fall least short of `minS` seconds on screen (a line can show from
 * its first word to the next line's first word, the last line to `until`), then the one whose
 * lines break after sentence ends, then after clause ends, and keep no sentence end inside a
 * line, then the one with lengths most even (least squared distance from the mean), so a
 * sentence does not end in a one-word line that flashes by. A single word longer than `maxChars`
 * gets a line of its own (the chars check then fails).
 */
export function balanceRun(
  words: readonly ClipWord[],
  maxChars: number,
  minS: number,
  until: number,
): ClipWord[][] {
  const length = (from: number, to: number) =>
    words
      .slice(from, to)
      .map((word) => word.word)
      .join(' ').length;
  const fits = (from: number, to: number) => to - from === 1 || length(from, to) <= maxChars;
  const shortfall = (from: number, to: number) => {
    const first = words[from];
    const end = words[to]?.start ?? until;
    return first === undefined ? 0 : Math.max(0, minS - (end - first.start));
  };
  // The cost of the break after the line, and of sentence ends inside it.
  const breaking = (from: number, to: number) => {
    const rank = to === words.length ? 2 : breakRank(words[to - 1]?.word ?? '');
    const inside = words.slice(from, to - 1).filter((word) => breakRank(word.word) === 2).length;
    const cost = rank === 2 ? 0 : rank === 1 ? CLAUSE_BREAK_COST : PLAIN_BREAK_COST;
    return cost + SENTENCE_INSIDE_COST * inside;
  };
  /*
   * The fewest lines, then the best split into exactly `count` lines against their mean length:
   * a dynamic programme over the word positions and the lines used so far.
   */
  const fewestLines = () => {
    const lines: number[] = [0];
    for (let to = 1; to <= words.length; to++) {
      let pick = Infinity;
      for (let from = 0; from < to; from++) {
        if (fits(from, to)) pick = Math.min(pick, (lines[from] ?? Infinity) + 1);
      }
      lines.push(pick);
    }
    return lines[words.length] ?? 1;
  };
  const solve = (count: number) => {
    const target = length(0, words.length) / count;
    // best[k][to]: the cheapest split of the first `to` words into `k` lines.
    const best: { cost: number; from: number }[][] = [
      Array.from({ length: words.length + 1 }, (_, to) => ({
        cost: to === 0 ? 0 : Infinity,
        from: 0,
      })),
    ];
    for (let k = 1; k <= count; k++) {
      const row: { cost: number; from: number }[] = [{ cost: Infinity, from: 0 }];
      for (let to = 1; to <= words.length; to++) {
        let pick = { cost: Infinity, from: 0 };
        for (let from = 0; from < to; from++) {
          const before = best[k - 1]?.[from]?.cost ?? Infinity;
          if (before === Infinity || !fits(from, to)) continue;
          const cost =
            before +
            (length(from, to) - target) ** 2 +
            SHORT_WEIGHT * shortfall(from, to) +
            breaking(from, to);
          if (cost < pick.cost) pick = { cost, from };
        }
        row.push(pick);
      }
      best.push(row);
    }
    const lines: ClipWord[][] = [];
    for (let k = count, to = words.length; k > 0 && to > 0; k--) {
      const from = best[k]?.[to]?.from ?? 0;
      lines.unshift(words.slice(from, to));
      to = from;
    }
    return { lines, cost: best[count]?.[words.length]?.cost ?? Infinity };
  };
  const fewest = fewestLines();
  const few = solve(fewest);
  const more = fewest < words.length ? solve(fewest + 1) : undefined;
  return more !== undefined && more.cost + EXTRA_LINE_COST < few.cost ? more.lines : few.lines;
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
  // A caption of two rows counts each row on its own.
  const longest = lines
    .flatMap((line) =>
      captionRows(
        line.words.map((word) => word.word),
        line.breaks,
      ).map((row) => ({ text: row.join(' ') })),
    )
    .reduce<{ text: string } | undefined>(
      (max, row) => (max === undefined || row.text.length > max.text.length ? row : max),
      undefined,
    );
  const unsafe = lines.filter((line) => !inside(line.box, plan.safe_zone));
  const at = `captions at ${plan.position ?? 'bottom'}`;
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
      evidence: `longest row "${longest?.text ?? ''}"`,
    },
    {
      name: 'safe_zone',
      metric: 'lines',
      value: unsafe.length,
      threshold: 0,
      verdict: unsafe.length === 0 ? 'pass' : 'fail',
      evidence:
        unsafe.length === 0
          ? `every line is drawn inside the safe zone (${at})`
          : `drawn outside the safe zone (${at}): ${unsafe.map((l) => `"${l.text}" at x ${round3(l.box.x)}, y ${round3(l.box.y)}, ${round3(l.box.width)}x${round3(l.box.height)}`).join(', ')}`,
    },
  ];
}

/**
 * Reads the `position` setting of `captions.make` and `captions.burn`: `top`, `middle`,
 * `bottom`, or a number from 0 to 1 (see `captionPosition`). No value is `bottom`. Throws a
 * ToolFailure for any other value.
 */
export function parsePosition(value: unknown): CaptionPosition {
  if (value === undefined) return 'bottom';
  const text = String(value).trim();
  const named = CAPTION_POSITIONS.find((name) => name === text);
  if (named !== undefined) return named;
  if (/^(0|1|0?\.\d+|0\.\d*|1\.0*)$/.test(text)) return Number(text);
  throw new ToolFailure(
    `--position ${text} is not a caption position`,
    'use top, middle, bottom, or a number from 0 (top) to 1 (bottom) of the safe zone',
  );
}

/**
 * Moves every caption of a plan to `position`. All captions share one baseline and their drawn
 * boxes move with it, so this is one vertical shift of the baseline and of every box: `bottom`
 * puts the baseline at 70% of the frame height; any other position puts the band that all the
 * captions cover (the tallest one included) at its place in the safe zone. A band taller than
 * the safe zone starts at the place and runs out of it, so the `safe_zone` check fails.
 */
export function placePlan(plan: CaptionPlan, position: CaptionPosition): CaptionPlan {
  let shift = Math.round(plan.frame.height * BASELINE_Y) - plan.style.baseline_y;
  if (position !== 'bottom' && plan.lines.length > 0) {
    const top = Math.min(...plan.lines.map((line) => line.box.y));
    const bottom = Math.max(...plan.lines.map((line) => line.box.y + line.box.height));
    const fraction = position === 'top' ? 0 : position === 'middle' ? 0.5 : position;
    const free = Math.max(0, plan.safe_zone.height - (bottom - top));
    shift = plan.safe_zone.y + fraction * free - top;
  }
  return {
    ...plan,
    position,
    style: { ...plan.style, baseline_y: round3(plan.style.baseline_y + shift) },
    lines: plan.lines.map((line) => ({
      ...line,
      box: { ...line.box, y: round3(line.box.y + shift) },
    })),
  };
}

/**
 * `captions.make`: makes a caption plan for a clip from the transcript of its source. The words
 * inside the clip's stretch of the source move to the clip timeline and are grouped into short
 * lines; each line is drawn once with the bundled font to measure where it lands. The plan
 * (JSON, see `captionPlan`) is what `captions.burn` draws; `position` places the captions (see
 * `placePlan`) and is recorded in the plan and the asset settings. Checks: every line inside the clip,
 * on screen at least `caption_min_s`, at most `caption_max_chars` characters, and inside the
 * safe zone of the `social-9x16` profile.
 */
export const captionsMake: ToolRun = async (input) => {
  const clip = asset(input, 'clip');
  const spoken = readTranscript(asset(input, 'transcript'));
  const range = clipRange(input, clip);
  const position = parsePosition(input.values['position']);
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
  const styleAt = (size: number): CaptionStyle => ({
    font_family: CAPTION_FONT.family,
    font_weight: CAPTION_FONT.weight,
    font_size: size,
    fill: FILL,
    highlight: HIGHLIGHT,
    highlight_text: HIGHLIGHT_TEXT,
    outline: OUTLINE,
    outline_width: round3(size * OUTLINE_EM),
    // Centred in the safe zone, not the frame, so the line keeps clear of the side buttons.
    centre_x: round3(safe.x + safe.width / 2),
    baseline_y: Math.round(frame.height * BASELINE_Y),
  });
  const grouped = breakLines(words, limits.caption_max_chars, limits.caption_min_s, duration);
  const texts = grouped.map((line) => line.words.map((word) => word.word));
  // Every drawn size scales with the font, so the widest line at 100 px sets the size.
  const widest = Math.max(
    ...grouped.map(
      (line, index) => lineBox(frame, styleAt(100), texts[index] ?? [], line.breaks).width,
    ),
  );
  const fill = Math.floor((FONT_FILL * safe.width * 100) / widest);
  const style = styleAt(
    Math.round(Math.min(Math.max(fill, FONT_MIN_AT_1080 * scale), FONT_MAX_AT_1080 * scale)),
  );
  const times = timeLines(
    grouped.map((line) => line.words),
    limits.caption_min_s,
    duration,
  );
  const lines: CaptionLine[] = grouped.map((line, index) => {
    const { start, end } = times[index] ?? { start: 0, end: 0 };
    const box = lineBox(frame, style, texts[index] ?? [], line.breaks);
    return {
      start,
      end,
      text: (texts[index] ?? []).join(' '),
      words: line.words.map((word) => ({
        start: Math.max(word.start, start),
        end: Math.min(word.end, end),
        word: word.word,
      })),
      breaks: line.breaks,
      box: {
        x: round3(box.x),
        y: round3(box.y),
        width: round3(box.width),
        height: round3(box.height),
      },
    };
  });
  const drawn: CaptionPlan = {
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
  const plan = placePlan(drawn, position);
  const file = join(input.outDir, 'captions.json');
  writeFileSync(file, `${JSON.stringify(plan, null, 2)}\n`);
  return { file, checks: planChecks(plan) };
};
