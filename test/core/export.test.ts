import { describe, expect, it } from 'vitest';
import { fcpTime, fcpxmlText, frameDuration } from '../../src/core/export/fcpxml.js';
import { otioText, toOtio } from '../../src/core/export/otio.js';
import {
  type ExportTimeline,
  formatReports,
  placeTimeline,
} from '../../src/core/export/timeline.js';

/*
 * The timeline writers on a fixed edit: a title card, a video stretch that crossfades in, a
 * still that dips in through black, an overlay, a sound track, a review note and a caption.
 * The two files must match the golden files in test/fixtures/export/ byte for byte; a change of
 * either writer shows as a diff there, to review by eye.
 */

const EDIT: ExportTimeline = {
  name: 'launch-cut-v2',
  fps: 30,
  width: 640,
  height: 360,
  fit: 'cover',
  media: [
    {
      key: 'title-1',
      name: 'title-1.png',
      url: 'media/title-1.png',
      kind: 'image',
      duration_s: null,
      width: 640,
      height: 360,
      fps: null,
      audio: false,
    },
    {
      key: 'as_01JD0000000000000000000001',
      name: 'pattern.mp4',
      url: 'media/pattern.mp4',
      kind: 'video',
      duration_s: 6,
      width: 1280,
      height: 720,
      fps: 30,
      audio: true,
    },
    {
      key: 'as_01JD0000000000000000000002',
      name: 'still.png',
      url: 'media/still.png',
      kind: 'image',
      duration_s: null,
      width: 800,
      height: 600,
      fps: null,
      audio: false,
    },
    {
      key: 'as_01JD0000000000000000000003',
      name: 'logo.png',
      url: 'media/logo.png',
      kind: 'image',
      duration_s: null,
      width: 200,
      height: 100,
      fps: null,
      audio: false,
    },
    {
      key: 'as_01JD0000000000000000000004',
      name: 'music.m4a',
      url: 'media/music.m4a',
      kind: 'audio',
      duration_s: 10,
      width: null,
      height: null,
      fps: null,
      audio: true,
    },
  ],
  clips: [
    {
      media: 'title-1',
      name: 'Field notes',
      kind: 'title',
      in_s: 0,
      length_s: 2,
      transition: { type: 'cut', duration: 0 },
      level_db: 0,
      title: { title: 'Field notes', background: '#0b0d12', color: '#f5f5f4' },
    },
    {
      media: 'as_01JD0000000000000000000001',
      name: 'pattern',
      kind: 'video',
      in_s: 1,
      length_s: 3,
      transition: { type: 'crossfade', duration: 0.5 },
      level_db: -6,
    },
    {
      media: 'as_01JD0000000000000000000002',
      name: 'still',
      kind: 'image',
      in_s: 0,
      length_s: 2,
      transition: { type: 'dip', duration: 0.5 },
      level_db: 0,
    },
  ],
  overlays: [
    {
      media: 'as_01JD0000000000000000000003',
      start_s: 0.5,
      end_s: 1.5,
      fade_s: 0.2,
      box: { x: 20, y: 20, width: 120 },
    },
  ],
  tracks: [
    {
      media: 'as_01JD0000000000000000000004',
      name: 'music bed',
      start_s: 0.5,
      in_s: 0,
      length_s: null,
      level_db: -12,
      fade_in_s: 0.2,
      fade_out_s: 1,
    },
  ],
  markers: [
    {
      at_s: 2.2,
      length_s: 0,
      name: 'Hold the shot longer',
      comment: 'agent: held it 1 s longer (addressed in v2)',
      done: true,
      note: 'nt_01JD0000000000000000000001',
    },
  ],
  captions: [{ start_s: 0.2, end_s: 1.4, text: 'Field notes\n& more' }],
};

describe('placeTimeline', () => {
  it('puts each edit point in the overlap of its transition, on whole frames', () => {
    const placed = placeTimeline(EDIT);

    expect(
      placed.clips.map(({ startF, lengthF, editF, visibleF, sourceF, transitionF, beforeF }) => ({
        startF,
        lengthF,
        editF,
        visibleF,
        sourceF,
        transitionF,
        beforeF,
      })),
    ).toEqual([
      { startF: 0, lengthF: 60, editF: 0, visibleF: 52, sourceF: 0, transitionF: 0, beforeF: 0 },
      {
        startF: 45,
        lengthF: 90,
        editF: 52,
        visibleF: 75,
        sourceF: 37,
        transitionF: 15,
        beforeF: 7,
      },
      {
        startF: 120,
        lengthF: 60,
        editF: 127,
        visibleF: 53,
        sourceF: 7,
        transitionF: 15,
        beforeF: 7,
      },
    ]);
    expect(placed.totalF).toBe(180);
    // The music has no out: it plays to the end of the timeline, not to the end of its file.
    expect(
      placed.tracks.map(({ startF, sourceF, lengthF }) => ({ startF, sourceF, lengthF })),
    ).toEqual([{ startF: 15, sourceF: 0, lengthF: 165 }]);
    expect(placed.markers.map(({ startF, lengthF }) => ({ startF, lengthF }))).toEqual([
      { startF: 66, lengthF: 1 },
    ]);
  });

  it('refuses a clip that shows no frame between its transitions', () => {
    // Transitions as long as the clip they join round to no frame between the edit points.
    const short: ExportTimeline = {
      ...EDIT,
      clips: [
        { ...EDIT.clips[0]!, length_s: 1 },
        { ...EDIT.clips[1]!, length_s: 1, transition: { type: 'crossfade', duration: 1 } },
        { ...EDIT.clips[2]!, length_s: 1, transition: { type: 'crossfade', duration: 1 } },
      ],
    };

    expect(() => placeTimeline(short)).toThrow(
      'clip 2 is too short to show a frame between its transitions',
    );
  });
});

describe('FCPXML times', () => {
  it('writes whole frames as reduced fractions of a second', () => {
    expect(fcpTime(0, 30)).toBe('0s');
    expect(fcpTime(90, 30)).toBe('3s');
    expect(fcpTime(91, 30)).toBe('91/30s');
    expect(fcpTime(30, 30000 / 1001)).toBe('1001/1000s');
    expect(frameDuration(30000 / 1001)).toEqual({ num: 1001, den: 30000 });
    expect(frameDuration(25)).toEqual({ num: 1, den: 25 });
  });
});

describe('the export files', () => {
  it('writes the fixed edit as the golden OpenTimelineIO file', async () => {
    await expect(otioText(placeTimeline(EDIT))).toMatchFileSnapshot(
      '../fixtures/export/launch-cut-v2.otio',
    );
  });

  it('writes the fixed edit as the golden FCPXML file', async () => {
    await expect(fcpxmlText(placeTimeline(EDIT))).toMatchFileSnapshot(
      '../fixtures/export/launch-cut-v2.fcpxml',
    );
  });

  it('lays out V1, V2, the clip sound on A1 and the music on A2, with the note on the stack', () => {
    const otio = toOtio(placeTimeline(EDIT)) as {
      tracks: {
        markers: { name: string; color: string }[];
        children: { name: string; kind: string; children: { OTIO_SCHEMA: string }[] }[];
      };
    };

    expect(
      otio.tracks.children.map((track) => [
        track.name,
        track.kind,
        track.children.map((item) => item.OTIO_SCHEMA).join(' '),
      ]),
    ).toEqual([
      ['V1', 'Video', 'Clip.2 Transition.1 Clip.2 Transition.1 Clip.2'],
      ['V2', 'Video', 'Gap.1 Clip.2'],
      ['A1', 'Audio', 'Gap.1 Clip.2 Gap.1'],
      ['A2', 'Audio', 'Gap.1 Clip.2'],
    ]);
    expect(otio.tracks.markers).toEqual([
      expect.objectContaining({ name: 'Hold the shot longer', color: 'GREEN' }),
    ]);
  });

  it('reports what each format keeps and drops of this edit', () => {
    expect(formatReports(placeTimeline(EDIT))).toEqual({
      otio: {
        keeps: [
          '3 clips on the main track, with their in and out points and media references',
          '1 crossfade as SMPTE dissolves',
          '1 title card as drawn PNG stills',
          "the clips' own sound on A1, under V1",
          '1 sound track on audio tracks of their own',
          '1 overlay on an upper video track',
          '1 review note as markers (red open, green addressed)',
        ],
        drops: [
          'dips to black (1) become dissolves; the dip is kept in metadata',
          'title text cannot be edited (the text is kept in metadata)',
          'clip and track levels (kept in metadata only; OpenTimelineIO has no standard gain)',
          'sound fades (kept in metadata)',
          'overlay position, size and fades (kept in metadata)',
          'the fit of other frame sizes (cover; kept in metadata)',
          '1 caption: OpenTimelineIO has no caption track (cues in metadata; the .srt beside the file)',
        ],
      },
      fcpxml: {
        keeps: [
          '3 clips on the main track, with their in and out points and media references',
          '1 crossfade as Cross Dissolve transitions (picture and sound)',
          '1 title card as drawn PNG stills',
          'clip and track levels (volume adjustments)',
          "the clips' own sound, in each clip",
          '1 sound track as connected audio clips',
          '1 overlay as connected clips above the picture',
          'the fit of other frame sizes (fill)',
          '1 review note as to-do markers (done when addressed)',
          '1 caption as an iTT caption lane',
        ],
        drops: [
          'dips to black (1) become Cross Dissolve transitions',
          'title text cannot be edited',
          'sound fades',
          'overlay position, size and fades (each overlay fits the frame)',
        ],
      },
    });
  });
});
