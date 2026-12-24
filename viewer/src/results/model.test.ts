import { describe, expect, it } from 'vitest';
import type { AssetType } from '../../../src/core/pure.js';
import { Job } from '../now/job-fixture.js';
import { openNoteIds, platformsOf, resultNotes, resultsText } from './model.js';

const text = (job: Job) => {
  const model = job.now();
  return resultsText(job.state(), model, model.results);
};
const clips = (count: number) =>
  new Job().plan(
    Array.from({ length: count }, (_, index) => {
      const id = `clip-${String(index + 1).padStart(2, '0')}`;
      return [id, `Moment ${index + 1}`, index * 30, index * 30 + 20];
    }),
  );

describe('the finished files of a job', () => {
  it('are the planned files with a version, each at its newest one that is not rejected', () => {
    const job = clips(3)
      .version('clip-01', 1)
      .version('clip-01', 2)
      .version('clip-02', 1)
      .version('clip-02', 2)
      .status('as_clip-02_v2', 'rejected');

    const { results } = job.now();

    expect(results.map((file) => [file.name, file.newest.label])).toEqual([
      ['01 Moment 1', 'v2'],
      ['02 Moment 2', 'v1'],
    ]);
    expect(results[0]?.versions.map((version) => version.asset)).toEqual([
      'as_clip-01_v1',
      'as_clip-01_v2',
    ]);
    expect(text(job).headline).toBe('2 of 3 clips are finished');
    expect(text(job.end())).toEqual({
      headline: '2 clips are ready to watch',
      sub: 'Click a clip to open it, or ask for a change.',
    });
  });

  it('are one entry for a file delivered to several platforms, under the version it came from', () => {
    const job = clips(1)
      .version('clip-01', 1)
      .deliver('clip-01', 'as_clip-01_v1', 'video', 'reels')
      .deliver('clip-01', 'as_clip-01_v1', 'video', 'shorts')
      .version('clip-01', 2)
      .end();

    const [file, ...more] = job.now().results;

    expect(more).toEqual([]);
    expect(file?.copies.map((copy) => [copy.platforms, copy.version?.label])).toEqual([
      [['reels'], 'v1'],
      [['shorts'], 'v1'],
    ]);
    // The newest version went nowhere yet.
    expect(platformsOf(file!)).toEqual([]);
    expect(platformsOf({ ...file!, newest: file!.versions[0]! })).toEqual(['reels', 'shorts']);
  });

  it.each([
    ['audio', '1 sound is ready to listen to'],
    ['image', '1 picture is ready to look at'],
    ['model3d', '1 3D model is ready'],
    ['text', '1 file is ready to read'],
  ] as [AssetType, string][])('are named by their kind: %s', (type, headline) => {
    expect(text(new Job().version('main', 1, type).end()).headline).toBe(headline);
  });

  it('are the picks of a job that made no versions, once it ended', () => {
    const job = new Job().take('cover', 'as_a', 'image').take('cover', 'as_b', 'image');
    job.status('as_a', 'picked');
    expect(job.now().results).toEqual([]);

    const [file] = job.end().now().results;

    expect(file?.newest.asset).toBe('as_a');
    expect(file?.versions).toHaveLength(2);
  });

  it('are none while nothing has a version', () => {
    expect(clips(2).now().results).toEqual([]);
  });

  it('stay when a note opens the job again', () => {
    const job = clips(1).version('clip-01', 1).end().note('as_clip-01_v1', 'Louder');
    const before = job.now().results.map((file) => file.newest.asset);

    expect(
      job
        .reopen('Louder')
        .now()
        .results.map((file) => file.newest.asset),
    ).toEqual(before);
  });
});

describe('the notes of a finished file', () => {
  it('are those on any of its versions, and the open ones wait for an answer', () => {
    const job = clips(2)
      .version('clip-01', 1)
      .version('clip-02', 1)
      .note('as_clip-01_v1', 'Louder')
      .note('as_clip-02_v1', 'Shorter')
      .version('clip-01', 2)
      .answer('Louder', 2);
    const [first] = job.now().results;

    expect(resultNotes(job.state(), first!).map(({ note, label }) => [note.text, label])).toEqual([
      ['Louder', 'v1'],
    ]);
    expect(openNoteIds(job.state())).toEqual(['n_7']);
  });
});
