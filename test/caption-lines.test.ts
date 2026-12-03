import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { captionRows } from '../src/tools/caption-render.js';
import { breakLines, isWeakEnd, timeLines } from '../src/tools/captions-make.js';

/*
 * The line breaker of captions.make on word times alone: the media and the drawing are proven
 * through the CLI in captions-delivery.test.ts.
 */

type ClipWord = Parameters<typeof breakLines>[0][number];

const MAX_CHARS = 24;
const MIN_S = 0.8;

/**
 * The lines that captions.make plans for `words` in a clip of `duration` seconds, with the
 * seconds each one shows.
 */
function plan(words: readonly ClipWord[], duration: number) {
  const lines = breakLines(words, MAX_CHARS, MIN_S, duration);
  const times = timeLines(
    lines.map((line) => line.words),
    MIN_S,
    duration,
  );
  return lines.map((line, index) => {
    const rows = captionRows(
      line.words.map((word) => word.word),
      line.breaks,
    ).map((row) => row.join(' '));
    const { start, end } = times[index] ?? { start: 0, end: 0 };
    return { rows, shown: Math.round((end - start) * 1000) / 1000 };
  });
}

/**
 * Words of one segment from `[word, start, end]` triples, moved by `offset` seconds.
 */
function segment(index: number, offset: number, words: [string, number, number][]): ClipWord[] {
  return words.map(([word, start, end]) => ({
    word,
    start: Math.round((start - offset) * 1000) / 1000,
    end: Math.round((end - offset) * 1000) / 1000,
    segment: index,
  }));
}

describe('the caption line breaker', () => {
  it('keeps every line of fast real speech on screen for the minimum, with made-up words', () => {
    /*
     * Word times of a fast stretch of a recorded speech (the words are made up, of the same
     * lengths). The clip starts 22.84 s before the first word. The fifth sentence used to break
     * into a line "island, the river" of 0.68 s: its first line had joined the sentence before
     * as a second row, and a caption of two rows took no more words.
     */
    const at = 1637.17;
    const words = [
      ...segment(0, at, [
        ['Yet', 1660.01, 1660.41],
        ['she', 1660.41, 1660.67],
        ['and', 1660.67, 1660.75],
        ['I', 1660.75, 1660.89],
        ['feel', 1660.89, 1661.15],
        ['this', 1661.15, 1662.03],
        ['is', 1662.03, 1662.15],
        ['a', 1662.15, 1662.27],
        ['quiet', 1662.27, 1662.49],
        ['moment.', 1662.49, 1662.81],
      ]),
      ...segment(1, at, [
        ['We', 1664.17, 1664.69],
        ['need', 1664.69, 1664.87],
        ['to', 1664.87, 1664.95],
        ['dig', 1664.95, 1665.15],
        ['our', 1665.15, 1665.39],
        ['gardens.', 1665.39, 1665.87],
      ]),
      ...segment(2, at, [
        ['We', 1666.01, 1666.07],
        ['plan', 1666.07, 1666.23],
        ['to', 1666.23, 1666.33],
        ['plant', 1666.33, 1666.61],
        ['our', 1666.61, 1666.79],
        ['potatoes.', 1666.79, 1667.19],
      ]),
      ...segment(3, at, [
        ['But', 1667.75, 1667.97],
        ['for', 1667.97, 1668.13],
        ['seasons', 1668.13, 1668.57],
        ['on', 1668.57, 1668.73],
        ['the', 1668.73, 1668.83],
        ['island,', 1668.83, 1669.11],
        ['the', 1669.57, 1669.95],
        ['river', 1669.95, 1670.17],
        ['project', 1670.17, 1670.59],
        ['has', 1670.59, 1670.81],
        ['shaped', 1670.81, 1671.01],
        ['fish', 1671.01, 1671.43],
        ['and', 1671.43, 1671.73],
        ['entire', 1671.73, 1672.07],
        ['neighbours.', 1672.07, 1672.51],
      ]),
      ...segment(4, at, [
        ['For', 1673.13, 1673.35],
        ['seasons', 1673.35, 1673.59],
        ['on', 1673.59, 1673.77],
        ['the', 1673.77, 1673.85],
        ['island,', 1673.85, 1674.13],
        ['the', 1674.21, 1674.31],
        ['river', 1674.31, 1674.53],
        ['project', 1674.53, 1674.89],
        ['has', 1674.89, 1675.13],
        ['improved', 1675.13, 1675.43],
        ['our', 1675.43, 1675.63],
        ['meals,', 1675.63, 1676.07],
      ]),
      ...segment(5, at, [
        ['advanced', 1676.07, 1676.63],
        ['our', 1676.63, 1676.91],
        ['markets,', 1676.91, 1677.47],
        ['strengthened', 1677.65, 1677.97],
        ['our', 1677.97, 1678.17],
        ['harbour', 1678.17, 1678.63],
        ['and', 1678.63, 1678.79],
        ['inspired', 1678.79, 1679.17],
        ['generations', 1679.17, 1679.69],
        ['of', 1679.69, 1679.89],
        ['islanders.', 1679.89, 1680.21],
      ]),
    ];

    const lines = plan(words, 43.34);

    expect(lines.filter((line) => line.shown < MIN_S - 0.001)).toEqual([]);
    expect(lines.map((line) => line.rows.join(' / '))).toContain(
      'For seasons on the / island, the river',
    );
    expect(
      lines
        .flatMap((line) => line.rows)
        .join(' ')
        .split(' '),
    ).toEqual(words.map((word) => word.word));
  });

  it('never ends a row on an article, preposition or conjunction when one word can move', () => {
    // One run of speech at about 3 words a second.
    const spoken = 'The real reason was the wind and the rain of the night'.split(' ');
    const words = segment(
      0,
      0,
      spoken.map((word, index): [string, number, number] => [
        word,
        0.2 + index * 0.33,
        0.5 + index * 0.33,
      ]),
    );

    const lines = plan(words, 5);

    const rows = lines.flatMap((line) => line.rows);
    expect(rows.filter((row) => isWeakEnd(row.split(' ').at(-1)!))).toEqual([]);
    expect(rows).toEqual(['The real reason was', 'the wind and the rain', 'of the night']);
    expect(lines.filter((line) => line.shown < MIN_S - 0.001)).toEqual([]);
    expect(rows.join(' ')).toBe(spoken.join(' '));
  });

  it('keeps a weak row end when no single word can move within the limits', () => {
    // A pause after "the": the next caption starts a new run, so no word may cross it.
    const words = [
      ...segment(0, 0, [
        ['We', 0, 0.3],
        ['saw', 0.3, 0.6],
        ['the', 0.6, 0.9],
      ]),
      ...segment(1, 0, [
        ['wind', 2, 2.3],
        ['today.', 2.3, 2.6],
      ]),
    ];

    expect(plan(words, 3.5).map((line) => line.rows.join(' / '))).toEqual([
      'We saw the',
      'wind today.',
    ]);
  });

  it('leaves no line in the middle of a clip of fast speech under the minimum on screen', () => {
    // Sentences of 2 to 14 words, spoken at 3 to 5 words a second, with pauses of 0.05 to 1.2 s.
    const sentence = fc.record({
      words: fc.array(
        fc.record({
          letters: fc.integer({ min: 1, max: 9 }),
          seconds: fc.integer({ min: 200, max: 333 }),
          gap: fc.integer({ min: 0, max: 50 }),
        }),
        { minLength: 2, maxLength: 14 },
      ),
      pause: fc.integer({ min: 50, max: 1200 }),
    });
    const speech = fc.record({
      lead: fc.integer({ min: 0, max: 500 }),
      sentences: fc.array(sentence, { minLength: 2, maxLength: 10 }),
      tail: fc.integer({ min: 0, max: 1000 }),
    });

    fc.assert(
      fc.property(speech, ({ lead, sentences, tail }) => {
        const words: ClipWord[] = [];
        let at = lead / 1000;
        sentences.forEach((spoken, index) => {
          for (const { letters, seconds, gap } of spoken.words) {
            const end = at + seconds / 1000;
            words.push({
              word: 'w'.repeat(letters),
              start: Math.round(at * 1000) / 1000,
              end: Math.round(end * 1000) / 1000,
              segment: index,
            });
            at = end + gap / 1000;
          }
          at += spoken.pause / 1000;
        });
        const duration = Math.round(((words.at(-1)?.end ?? 0) + tail / 1000) * 1000) / 1000;

        const lines = plan(words, duration);

        // Only the first or the last line of the clip may be cut short by the clip.
        const middle = lines.slice(1, -1);
        expect(middle.filter((line) => line.shown < MIN_S - 0.001)).toEqual([]);
        for (const line of lines) {
          expect(line.rows.length).toBeLessThanOrEqual(2);
          for (const row of line.rows) expect(row.length).toBeLessThanOrEqual(MAX_CHARS);
        }
        expect(lines.flatMap((line) => line.rows).join(' ')).toBe(
          words.map((word) => word.word).join(' '),
        );
      }),
      { seed: 20261203, numRuns: 300 },
    );
  });
});
