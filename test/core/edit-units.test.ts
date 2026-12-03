import { describe, expect, it } from 'vitest';
import { type EditList, editList, editTimeline } from '../../src/core/schema/edit-list.js';
import { zipEntries } from '../../src/tools/deliver-file.js';
import { needsCredit } from '../../src/tools/rights-log.js';
import { parseSceneCuts, shotsFromCuts } from '../../src/tools/scene-detect.js';
import {
  type SubjectFile,
  cropAt,
  cropSize,
  pathAt,
  smoothPath,
} from '../../src/tools/subject-path.js';
import { cueProblems, cuesFrom, parseSubtitles, toSrt, toVtt } from '../../src/tools/subtitles.js';
import { titleColumn, wrapWords } from '../../src/tools/title-card.js';
import { searchFrames, transcriptHits } from '../../src/tools/video-search.js';

const ASSET = 'as_01JD0000000000000000000001';

function list(clips: unknown[]): EditList {
  return editList.parse({ size: { width: 1920, height: 1080 }, fps: 30, clips });
}

describe('the edit list timeline', () => {
  it('overlaps clips by their crossfade and dip, and starts each clip where the last one fades', () => {
    const timeline = editTimeline(
      list([
        { title: 'Open', duration: 3 },
        { asset: ASSET, in: 10, out: 16, transition: { type: 'crossfade', duration: 1 } },
        { asset: ASSET, duration: 4, transition: { type: 'dip', duration: 0.5 } },
        { asset: ASSET, in: 0, out: 2 },
      ]),
    );

    expect(timeline.clips.map((clip) => [clip.start, clip.end])).toEqual([
      [0, 3],
      [2, 8],
      [7.5, 11.5],
      [11.5, 13.5],
    ]);
    expect(timeline.duration).toBe(13.5);
  });

  it.each([
    [
      'a transition into the first clip',
      [{ asset: ASSET, in: 0, out: 2, transition: { type: 'crossfade', duration: 1 } }],
      'clip 1 has a transition, but no clip comes before it',
    ],
    [
      'a crossfade as long as a clip it joins',
      [
        { asset: ASSET, in: 0, out: 2 },
        { asset: ASSET, in: 0, out: 1, transition: { type: 'crossfade', duration: 1 } },
      ],
      'the crossfade into clip 2 (1 s) is not shorter than the clips it joins',
    ],
    [
      'a dip with no duration',
      [
        { asset: ASSET, in: 0, out: 2 },
        { asset: ASSET, in: 0, out: 2, transition: { type: 'dip' } },
      ],
      'the dip into clip 2 needs a duration above 0',
    ],
    [
      'a clip that ends before it starts',
      [{ asset: ASSET, in: 5, out: 2 }],
      'clip 1 ends before it starts',
    ],
  ])('refuses %s', (_name, clips, message) => {
    expect(() => editTimeline(list(clips))).toThrow(message);
  });
});

describe('subtitles', () => {
  const box = { x: 0, y: 0, width: 100, height: 40 };
  const plan = {
    clip: ASSET,
    transcript: ASSET,
    source_in_s: 10,
    source_out_s: 13,
    duration_s: 3,
    frame: { width: 1080, height: 1920 },
    safe_zone: box,
    style: {
      ...{ font_family: 'Sans', font_weight: 700, font_size: 64, fill: '#fff' },
      ...{ highlight: '#ff0', highlight_text: '#000', outline: '#000', outline_width: 4 },
      ...{ centre_x: 540, baseline_y: 1400 },
    },
    max_chars: 16,
    min_on_screen_s: 0.8,
    lines: [
      {
        ...{ start: 0, end: 1.4, text: 'Lift off in three two', breaks: [3], box },
        words: ['Lift', 'off', 'in', 'three', 'two'].map((word, index) => ({
          word,
          start: index * 0.28,
          end: index * 0.28 + 0.28,
        })),
      },
    ],
  };

  it('reads a caption plan line by line, one row per break', () => {
    expect(cuesFrom(plan)).toEqual([{ start: 0, end: 1.4, text: 'Lift off in\nthree two' }]);
  });

  it('writes SRT and VTT that read back to the same cues', () => {
    const cues = [
      { start: 0, end: 1.25, text: 'First line' },
      { start: 61.5, end: 3723.042, text: 'Two\nlines' },
    ];

    expect(toSrt(cues)).toBe(
      '1\n00:00:00,000 --> 00:00:01,250\nFirst line\n\n2\n00:01:01,500 --> 01:02:03,042\nTwo\nlines\n',
    );
    expect(toVtt(cues)).toBe(
      'WEBVTT\n\n00:00:00.000 --> 00:00:01.250\nFirst line\n\n00:01:01.500 --> 01:02:03.042\nTwo\nlines\n',
    );
    expect(parseSubtitles(toSrt(cues))).toEqual(cues);
    expect(parseSubtitles(toVtt(cues))).toEqual(cues);
  });

  it('names each timing problem', () => {
    expect(
      cueProblems(
        [
          { start: 0, end: 2, text: 'one' },
          { start: 1.5, end: 1, text: ' ' },
          { start: 3, end: 9, text: 'three' },
        ],
        8,
      ),
    ).toEqual([
      'cue 2 has no text',
      'cue 2 ends before it starts',
      'cue 2 starts before cue 1 ends',
      'cue 3 ends at 9 s, after the video (8 s)',
    ]);
    expect(cueProblems([])).toEqual(['no cues']);
  });

  it('refuses a JSON file that is neither a caption plan nor a transcript', () => {
    expect(() => cuesFrom({ shots: [] })).toThrow();
  });
});

describe('zip entries', () => {
  /**
   * A zip of only a central directory and its end record, with one record per name.
   */
  function zipOf(names: string[]): Buffer {
    const records = names.map((name) => {
      const bytes = Buffer.from(name, 'utf8');
      const record = Buffer.alloc(46);
      record.writeUInt32LE(0x02014b50, 0);
      record.writeUInt16LE(bytes.length, 28);
      return Buffer.concat([record, bytes]);
    });
    const directory = Buffer.concat(records);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(names.length, 10);
    end.writeUInt32LE(directory.length, 12);
    end.writeUInt32LE(0, 16);
    return Buffer.concat([directory, end]);
  }

  it('reads every name of the central directory, also one that leaves the folder', () => {
    expect(zipEntries(zipOf(['notes.txt', 'media/cut.mp4', '../escape.txt']))).toEqual([
      'notes.txt',
      'media/cut.mp4',
      '../escape.txt',
    ]);
  });

  it('throws on bytes with no end record', () => {
    expect(() => zipEntries(Buffer.from('not a zip'))).toThrow('no zip end record');
  });
});

describe('the rights log', () => {
  it.each([
    ['CC BY 4.0', true],
    ['CC-BY-SA-3.0', true],
    ['cc by-nc 2.0', true],
    ['CC0', false],
    ['public-domain', false],
    ['NASA-media-guidelines', false],
  ])('asks a credit line of %s: %s', (licence, needed) => {
    expect(needsCredit(licence)).toBe(needed);
  });
});

describe('the subject path of video.reframe', () => {
  const subjects = (xs: number[], step = 0.25): SubjectFile => ({
    width: 1920,
    height: 1080,
    fps: 1 / step,
    duration_s: xs.length * step,
    samples: xs.map((x, index) => ({
      t: index * step,
      subjects: [
        { kind: 'person', x: 0, y: 0, w: 1920, h: 1080, score: 0.5 },
        { kind: 'face', x: x - 50, y: 450, w: 100, h: 100, score: 0.9 },
      ],
    })),
  });

  it('follows the face over a person, averaged over the window and capped in speed', () => {
    const path = smoothPath(subjects([400, 400, 1600, 1600]), [], {
      window_s: 0.5,
      max_speed: 1600,
    });

    // The window averages each sample with its neighbours; the cap allows 400 px per 0.25 s.
    expect(path.map((point) => Math.round(point.x))).toEqual([400, 800, 1200, 1600]);
    expect(path.every((point) => point.y === 500)).toBe(true);
  });

  it('restarts at a cut: no average and no speed cap across it', () => {
    const path = smoothPath(subjects([400, 400, 1600, 1600]), [0.5], {
      window_s: 1,
      max_speed: 10,
    });

    expect(path.map((point) => Math.round(point.x))).toEqual([400, 400, 1600, 1600]);
    expect(pathAt(path, 0.45, [0.5]).x).toBe(400);
    expect(pathAt(path, 0.5, [0.5]).x).toBe(1600);
  });

  it('crops the largest window of the aspect and keeps it inside the frame', () => {
    const crop = cropSize({ width: 1920, height: 1080 }, { width: 9, height: 16 });

    expect(crop).toEqual({ w: 606, h: 1080 });
    const safe = { top: 0.14, bottom: 0.2, left: 0.06, right: 0.06 };
    expect(cropAt({ x: 960, y: 540 }, crop, { width: 1920, height: 1080 }, safe)).toEqual({
      x: 658,
      y: 0,
    });
    expect(cropAt({ x: 1900, y: 540 }, crop, { width: 1920, height: 1080 }, safe)).toEqual({
      x: 1314,
      y: 0,
    });
  });
});

describe('title cards', () => {
  it('keep their text to the centre column of a 9:16 crop', () => {
    expect(titleColumn(1920, 1080)).toBe(486);
    expect(titleColumn(1080, 1920)).toBe(864);
  });

  it('wrap at spaces and keep a long word whole', () => {
    expect(wrapWords('A short film about the launch pad', 12)).toEqual([
      'A short film',
      'about the',
      'launch pad',
    ]);
    expect(wrapWords('Supercalifragilistic day', 10)).toEqual(['Supercalifragilistic', 'day']);
  });
});

describe('scenes and search', () => {
  it('reads the cut times and scores of the ffmpeg scene log, and makes shots of them', () => {
    const log = [
      'frame:0    pts:60     pts_time:2.0',
      'lavfi.scene_score=0.812',
      'frame:1    pts:120    pts_time:4.0',
      'lavfi.scene_score=0.455',
    ].join('\n');

    expect(parseSceneCuts(log)).toEqual([
      { at: 2, score: 0.812 },
      { at: 4, score: 0.455 },
    ]);
    expect(
      shotsFromCuts(parseSceneCuts(log), 6).map((shot) => [shot.start, shot.end, shot.score]),
    ).toEqual([
      [0, 2, 0],
      [2, 4, 0.812],
      [4, 6, 0.455],
    ]);
  });

  it('takes a frame at each shot middle, and splits a long shot into parts of 4 s or less', () => {
    expect(
      searchFrames([
        { index: 0, start: 0, end: 2, score: 0 },
        { index: 1, start: 2, end: 12, score: 0.5 },
      ]).map((frame) => [frame.t, frame.start, frame.end]),
    ).toEqual([
      [1, 0, 2],
      [3.667, 2, 5.333],
      [7, 5.333, 8.667],
      [10.333, 8.667, 12],
    ]);
  });

  it('scores a transcript segment by the share of query words it holds', () => {
    const text = {
      language: 'en',
      duration_s: 10,
      segments: [
        { start: 0, end: 3, text: 'The rocket lifts off.', words: [] },
        { start: 3, end: 6, text: 'A rocket on the pad at dawn.', words: [] },
        { start: 6, end: 9, text: 'Nothing here.', words: [] },
      ],
    };

    expect(transcriptHits(text, 'rocket on the pad').map((hit) => [hit.start, hit.score])).toEqual([
      [0, 0.5],
      [3, 1],
    ]);
  });
});
