import { captionPlan } from '../core/schema/caption-plan.js';
import { transcript } from '../core/schema/transcript.js';
import { ToolFailure } from '../core/tools/contract.js';

/**
 * One subtitle cue: its start and end in seconds and its text (one or more lines).
 */
export interface Cue {
  start: number;
  end: number;
  text: string;
}

/**
 * The cues of a caption plan (`captions.make`: one cue per caption line, its row breaks kept) or
 * of a transcript (`speech.transcribe`: one cue per segment). Throws a ToolFailure for any other
 * JSON.
 */
export function cuesFrom(json: unknown): Cue[] {
  const plan = captionPlan.safeParse(json);
  if (plan.success) {
    return plan.data.lines.map((line) => {
      const rows: string[] = [];
      let row: string[] = [];
      line.words.forEach((word, index) => {
        if (line.breaks.includes(index) && row.length > 0) {
          rows.push(row.join(' '));
          row = [];
        }
        row.push(word.word);
      });
      rows.push(row.join(' '));
      return { start: line.start, end: line.end, text: rows.join('\n') };
    });
  }
  const text = transcript.safeParse(json);
  if (text.success) {
    return text.data.segments
      .filter((segment) => segment.text.trim() !== '')
      .map((segment) => ({ start: segment.start, end: segment.end, text: segment.text.trim() }));
  }
  throw new ToolFailure(
    'the source is neither a caption plan nor a transcript',
    'pass the asset_id that captions.make or speech.transcribe printed',
  );
}

function stamp(seconds: number, separator: ',' | '.'): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const pad = (value: number, size = 2) => String(value).padStart(size, '0');
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  return `${pad(h)}:${pad(m)}:${pad(s)}${separator}${pad(ms % 1000, 3)}`;
}

/**
 * The cues as SubRip text (`.srt`): numbered blocks, `HH:MM:SS,mmm --> HH:MM:SS,mmm`.
 */
export function toSrt(cues: readonly Cue[]): string {
  return cues
    .map(
      (cue, index) =>
        `${index + 1}\n${stamp(cue.start, ',')} --> ${stamp(cue.end, ',')}\n${cue.text}\n`,
    )
    .join('\n');
}

/**
 * The cues as WebVTT text (`.vtt`): the `WEBVTT` header, then `HH:MM:SS.mmm --> HH:MM:SS.mmm`
 * blocks.
 */
export function toVtt(cues: readonly Cue[]): string {
  const blocks = cues.map(
    (cue) =>
      `${stamp(cue.start, '.')} --> ${stamp(cue.end, '.')}\n${cue.text.replaceAll('-->', '->')}\n`,
  );
  return `WEBVTT\n\n${blocks.join('\n')}`;
}

/**
 * Reads SubRip or WebVTT text back into cues, so the delivered file is checked as a player
 * reads it. Throws on a block it cannot read.
 */
export function parseSubtitles(text: string): Cue[] {
  const time = /(\d{2,}):(\d{2}):(\d{2})[,.](\d{3})/;
  const seconds = (value: string) => {
    const match = time.exec(value);
    if (match === null) throw new Error(`not a time: ${value}`);
    const [, h, m, s, ms] = match.map(Number) as [number, number, number, number, number];
    return h * 3600 + m * 60 + s + ms / 1000;
  };
  return text
    .replace(/^WEBVTT[^\n]*\n/, '')
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter((block) => block !== '')
    .map((block) => {
      const lines = block.split('\n');
      const at = lines.findIndex((line) => line.includes('-->'));
      const timing = lines[at];
      if (at === -1 || timing === undefined)
        throw new Error(`a block without a time line: ${block}`);
      const [from = '', to = ''] = timing.split('-->');
      return { start: seconds(from), end: seconds(to), text: lines.slice(at + 1).join('\n') };
    });
}

/**
 * The timing problems of a cue list: a cue with no text, one that ends before it starts, one
 * that starts before the cue before it ends, and (with `duration`) one that ends after the video.
 */
export function cueProblems(cues: readonly Cue[], duration?: number): string[] {
  const problems: string[] = [];
  cues.forEach((cue, index) => {
    const n = index + 1;
    if (cue.text.trim() === '') problems.push(`cue ${n} has no text`);
    if (!(cue.end > cue.start)) problems.push(`cue ${n} ends before it starts`);
    const before = cues[index - 1];
    if (before !== undefined && cue.start < before.end - 0.001)
      problems.push(`cue ${n} starts before cue ${index} ends`);
    if (duration !== undefined && cue.end > duration + 0.05) {
      problems.push(`cue ${n} ends at ${cue.end} s, after the video (${duration} s)`);
    }
  });
  if (cues.length === 0) problems.push('no cues');
  return problems;
}
