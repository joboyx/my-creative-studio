import { describe, expect, it } from 'vitest';
import type { AssetRecord, AssetType } from '../../../src/core/pure.js';
import { Job } from '../now/job-fixture.js';
import {
  downloadsOf,
  isUndelivered,
  openNoteIds,
  platformsOf,
  resultNotes,
  resultsText,
} from './model.js';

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
    ['audio', '1 sound is ready to listen to', 'Play it here, or ask for a change.'],
    ['image', '1 picture is ready to look at', 'Look at it here, or ask for a change.'],
    ['model3d', '1 3D model is ready', 'Open it here, or ask for a change.'],
    ['text', '1 file is ready to read', 'Read it here, or ask for a change.'],
  ] as [AssetType, string, string][])('are named by their kind: %s', (type, headline, sub) => {
    expect(text(new Job().version('main', 1, type).end())).toEqual({ headline, sub });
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

describe('the files to keep of a version', () => {
  const PREVIEW = 'assets/video/as_clip-01_v1.preview.mp4';
  const prores = {
    path: 'assets/video/as_clip-01_v1.mov',
    made: { tool: 'video.cut', settings: { preview: PREVIEW }, deterministic: true },
  };
  const downloads = (job: Job, here: (asset: string) => boolean = () => true) => {
    const [file] = job.now().results;
    return downloadsOf(file!, file!.versions[0]!, (record) => here(record.id)).map(
      ({ record, label, name }) => [record.id, label, name],
    );
  };
  const cut = (more: Partial<AssetRecord> = {}) => {
    const job = clips(1).version('clip-01', 1);
    Object.assign(job.assets[0]!, { path: 'assets/video/as_clip-01_v1.mp4' }, more);
    return job;
  };
  const deliver = (job: Job, platform: string) => {
    job.deliver('clip-01', 'as_clip-01_v1', 'video', platform);
    job.assets.at(-1)!.path += '.mp4';
    return job;
  };

  it('are the file of the version, under its own ending', () => {
    expect(downloads(cut())).toEqual([['as_clip-01_v1', 'Download', 'clip-01-v1.mp4']]);
  });

  it('say that only the light preview of a ProRes file is there, under the ending of the preview', () => {
    const light = [['as_clip-01_v1', 'Download light preview', 'clip-01-v1-preview.mp4']];
    expect(downloads(cut(prores))).toEqual(light);
    // A shared copy has no tool settings; its media path names the preview.
    expect(downloads(cut({ path: 'media/0a1b.preview.mp4' }))).toEqual(light);
  });

  it('are the delivered copy when there is one, and each by its platform when there are more', () => {
    const one = deliver(cut(prores), 'reels');
    expect(downloads(one)).toEqual([['as_clip-01_reels_out', 'Download', 'clip-01-v1.mp4']]);
    expect(downloads(deliver(one, 'shorts'))).toEqual([
      ['as_clip-01_reels_out', 'Download for reels', 'clip-01-v1-reels.mp4'],
      ['as_clip-01_shorts_out', 'Download for shorts', 'clip-01-v1-shorts.mp4'],
    ]);
  });

  it('do not call a new version delivered while the delivered file is the rejected one', () => {
    const job = new Job().version('film', 1).deliver('film', 'as_film_v1');
    const now = job.version('film', 2).status('as_film_v1', 'rejected').end().now();
    const [file] = now.results;

    expect(platformsOf(file!)).toEqual([]);
    expect(isUndelivered(file!, file!.newest)).toBe(true);
    expect(now.headline).toBe('Finished: 1 video is ready');
    expect(now.files[0]).toMatchObject({
      stateText: 'v2 is not delivered yet',
      reason: 'The delivered file is still v1',
    });
  });

  it('are named by themselves when they were made for no platform, such as a print and a post', () => {
    const job = new Job().version('poster', 1, 'image');
    job.deliver('poster', 'as_poster_v1', 'image', 'images');
    job.assets.at(-1)!.path += '.png';
    job.deliver('poster-post', 'as_poster_v1', 'image', 'images');
    job.assets.at(-1)!.path += '.jpg';

    expect(platformsOf(job.end().now().results[0]!)).toEqual([]);
    expect(downloads(job).map(([, label, name]) => [label, name])).toEqual([
      ['Download poster (PNG)', 'poster-v1.png'],
      ['Download poster-post (JPG)', 'poster-post-v1.jpg'],
    ]);
  });

  it('are the version when a shared copy left the delivered file out, and none with no file', () => {
    const job = deliver(cut(), 'reels');
    expect(downloads(job, (asset) => asset === 'as_clip-01_v1')).toEqual([
      ['as_clip-01_v1', 'Download', 'clip-01-v1.mp4'],
    ]);
    expect(downloads(job, () => false)).toEqual([]);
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
