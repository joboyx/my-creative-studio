import { describe, expect, it } from 'vitest';
import {
  type AssetRecord,
  type AssetType,
  type CheckVerdict,
  fold,
} from '../../../src/core/pure.js';
import { LogBuilder } from '../model/run-fixture.js';
import { type NowModel, buildNow } from './model.js';
import { tileAspect } from './parts.js';

/*
 * A made-up job: a run log with one line per file, review and answer, and the asset records the
 * files get.
 */
class Job {
  readonly log = new LogBuilder();
  readonly assets: AssetRecord[] = [];

  constructor(budget_usd = 0) {
    this.log.add('run.start', 'user', {
      title: 'Harbour job',
      size: 'standard',
      budget_usd,
      gates: 'checkpoints',
    });
  }

  plan(
    rows: [id: string, title: string, from: number, to: number][],
    files?: [id: string, title: string, lengthS?: number][],
    id = 'plan',
  ) {
    this.log.add('doc.put', 'agent', {
      block: 'storyboard',
      id,
      body: {
        rows: rows.map(([id, title, in_s, out_s]) => ({
          id,
          title,
          in_s,
          out_s,
          hook: 'A hook',
          why: 'A reason',
        })),
        ...(files === undefined
          ? {}
          : { deliverables: files.map(([id, title, length_s = 30]) => ({ id, title, length_s })) }),
      },
    });
    return this;
  }

  file(id: string, type: AssetType, more: Partial<AssetRecord> = {}) {
    this.assets.push({
      v: 1,
      id,
      path: `assets/${type}/${id}`,
      type,
      hash: `sha256:${'0'.repeat(64)}`,
      parents: ['as_source'],
      made: { tool: 'video.cut', deterministic: true },
      cost_usd: 0,
      rights: { source: null, licence: 'public-domain', ai_made: false, people: [] },
      ...more,
    });
    this.log.add('asset.add', 'studio', { asset: id });
    return this;
  }

  version(deliverable: string, version: number, type: AssetType = 'video') {
    const asset = `as_${deliverable}_v${version}`;
    this.file(asset, type);
    this.log.add('version.add', 'agent', { deliverable, version, asset });
    return this;
  }

  take(slot: string, asset: string, type: AssetType) {
    this.file(asset, type);
    this.log.events.pop();
    this.log.add('asset.add', 'studio', { asset, slot });
    return this;
  }

  review(asset: string, verdict: CheckVerdict, value?: number, evidence?: string) {
    this.log.add('check', 'agent', {
      id: `review-${asset}`,
      kind: 'reviewed',
      name: 'reviewer',
      asset,
      verdict,
      ...(value === undefined ? {} : { value }),
      ...(evidence === undefined ? {} : { evidence }),
    });
    return this;
  }

  deliver(deliverable: string, from: string, type: AssetType = 'video', platform = 'reels') {
    const asset = `as_${deliverable}_${platform}_out`;
    this.file(asset, type, {
      parents: [from],
      made: { tool: 'deliver.platform', deterministic: true },
    });
    this.log.events.pop();
    this.log.add('asset.add', 'studio', { asset, deliver: { platform, deliverable } });
    return this;
  }

  status(asset: string, status: 'picked' | 'rejected') {
    this.log.add('asset.status', 'agent', { asset, status });
    return this;
  }

  final(answer: string) {
    this.log
      .add('gate.open', 'agent', { gate: 'final', title: 'Ship it?', options: [] })
      .add('gate.resolve', 'user', { gate: 'final', answer });
    return this;
  }

  note(asset: string, text: string) {
    this.log.add('note.add', 'user', { note: `n_${text.length}`, asset, text });
    return this;
  }

  answer(text: string, addressed_in: number) {
    const answer = { note: `n_${text.length}`, text: 'Done.', addressed_in };
    this.log.add('note.answer', 'agent', answer);
    return this;
  }

  end() {
    this.log.add('run.end', 'agent', {});
    return this;
  }

  now(): NowModel {
    return buildNow({
      state: fold(this.log.events),
      events: this.log.events,
      assets: this.assets,
    });
  }
}

const states = (model: NowModel) => model.files.map((part) => [part.id, part.stateText]);
const step = (model: NowModel, id: string) => model.steps.find((entry) => entry.id === id)?.text;
const newsTexts = (model: NowModel) => model.news.map((line) => line.text);

describe('a batch of clips', () => {
  const job = new Job()
    .plan([
      ['clip-01', 'The lighthouse', 10, 30],
      ['clip-02', 'The storm', 300, 330],
      ['clip-03', 'The ferry', 100, 120],
      ['clip-04', 'The gulls', 500, 520],
    ])
    .version('clip-01', 1)
    .version('clip-02', 1)
    .version('clip-03', 1)
    .review('as_clip-01_v1', 'pass', 7)
    .review('as_clip-02_v1', 'fail', 4, 'The caption covers the face.');

  it('says how each clip does and why one needs a fix', () => {
    const model = job.now();
    expect(states(model)).toEqual([
      ['clip-01', 'Passed 7/10'],
      ['clip-02', 'Needs a fix'],
      ['clip-03', 'Drafted'],
      ['clip-04', 'Not started'],
    ]);
    expect(model.files[1]?.reason).toBe('The caption covers the face.');
    expect(model.files.map((part) => part.number)).toEqual(['01', '02', '03', '04']);
  });

  it('counts the clips in the headline and the steps, and shows them as a grid', () => {
    const model = job.now();
    expect(model.headline).toBe('Making the clips: 1 of 4 passed');
    expect(model.sub).toBe('Nothing is waiting on you.');
    expect(step(model, 'plan')).toBe('4 clips planned');
    expect(step(model, 'files')).toBe('3 of 4 drafted');
    expect(step(model, 'review')).toBe('2 checked: 1 passed, 1 needs a fix');
    expect(model.layout).toBe('many');
    // The rows are moments of a source, not shots of one video.
    expect(model.pieces).toEqual([]);
    expect(model.strip).toBe(false);
  });

  it('tells the news in groups, newest first', () => {
    expect(newsTexts(job.now())).toEqual([
      'Reviewed 2 clips: 1 passed, 1 needs a fix',
      'Drafted 3 clips',
    ]);
  });
});

describe('a fix after a failed review', () => {
  const failed = () =>
    new Job()
      .plan([
        ['clip-01', 'The lighthouse', 10, 30],
        ['clip-02', 'The storm', 300, 330],
      ])
      .version('clip-01', 1)
      .version('clip-01', 2);

  it('waits for a review once a newer version comes', () => {
    const job = failed().review('as_clip-01_v2', 'fail', 3, 'Too quiet.').version('clip-01', 3);
    expect(job.now().files[0]).toMatchObject({ state: 'fixed', reason: null });
    job.review('as_clip-01_v3', 'pass', 8);
    expect(job.now().files[0]).toMatchObject({ state: 'passed', stateText: 'Passed 8/10' });
  });

  it('still needs the fix when the newer version was there before the review', () => {
    // The reviewer judged v1 after v2 came, so nothing answers the review yet.
    // (A real job had this: v7 failed its review after v8, a live preview, was there.)
    const job = failed().review('as_clip-01_v1', 'fail', 3, 'Too quiet.');
    expect(job.now().files[0]).toMatchObject({ state: 'fix', reason: 'Too quiet.' });
  });

  it('drops a pass that a newer version is not covered by, and reads a skipped review as none', () => {
    const job = failed().review('as_clip-01_v2', 'pass', 8).version('clip-01', 3);
    expect(job.now().files[0]?.state).toBe('drafted');
    job.review('as_clip-01_v3', 'not_run');
    expect(job.now().files[0]?.state).toBe('drafted');
  });
});

describe('the file that counts', () => {
  const state = (job: Job) => job.now().files[0]?.stateText;

  it('is judged by its own review, whatever happened to a file that is out', () => {
    const picked = new Job()
      .take('intro', 'as_one', 'video')
      .review('as_one', 'pass', 8)
      .status('as_one', 'picked')
      .take('intro', 'as_two', 'video');
    // Take 2 is only another try: the picked take 1 still holds its pass.
    expect(state(picked)).toBe('Passed 8/10');
    picked.review('as_two', 'fail', 3, 'Shaky.').status('as_two', 'rejected');
    expect(state(picked)).toBe('Passed 8/10');
  });

  it('keeps its pass when a later version is rejected', () => {
    const job = () => new Job().version('intro', 1).review('as_intro_v1', 'pass', 8);
    expect(state(job().version('intro', 2).status('as_intro_v2', 'rejected'))).toBe('Passed 8/10');
    const failed = job().version('intro', 2).review('as_intro_v2', 'fail', 3, 'Shaky.');
    expect(state(failed.status('as_intro_v2', 'rejected'))).toBe('Passed 8/10');
  });
});

describe('the answer of the user', () => {
  const clips = () =>
    new Job()
      .version('clip-01', 1)
      .version('clip-02', 1)
      .review('as_clip-01_v1', 'pass', 7)
      .review('as_clip-02_v1', 'pass', 8);

  it('counts more than the review of an earlier version', () => {
    const job = new Job()
      .version('clip-01', 1)
      .review('as_clip-01_v1', 'fail', 3, 'Too quiet.')
      .status('as_clip-01_v1', 'rejected')
      .version('clip-01', 2);
    expect(job.now().files[0]?.stateText).toBe('Fixed, waiting for review');
    expect(job.final('approve').now().files[0]?.stateText).toBe('Approved by you');
  });

  it('asks for a fix where the user pinned a note, until the note is answered', () => {
    const job = clips().note('as_clip-02_v1', 'Start one second later.').final('notes');
    expect(job.now().headline).toBe('Reviewing the clips: 1 of 2 passed');
    expect(job.now().files[1]).toMatchObject({
      state: 'fix',
      reason: 'You noted: Start one second later.',
    });
    job.version('clip-02', 2);
    expect(job.now().files[1]?.stateText).toBe('Fixed, waiting for review');
  });

  it('counts a note on an earlier version that came after the current one, until it is answered', () => {
    const late = 'Start one second later.';
    const job = new Job().version('clip-01', 1).version('clip-01', 2).note('as_clip-01_v1', late);
    expect(job.now().files[0]).toMatchObject({ state: 'fix', reason: `You noted: ${late}` });
    expect(job.answer(late, 2).now().files[0]?.stateText).toBe('Fixed, waiting for review');
    expect(job.review('as_clip-01_v2', 'pass', 8).now().files[0]?.stateText).toBe('Passed 8/10');
  });

  it('counts such a note more than the review the current version passed', () => {
    const late = 'Start one second later.';
    const job = new Job()
      .version('clip-01', 1)
      .version('clip-01', 2)
      .review('as_clip-01_v2', 'pass', 8)
      .note('as_clip-01_v1', late);
    expect(job.now().files[0]).toMatchObject({ state: 'fix', reason: `You noted: ${late}` });
    expect(job.final('approve').now().files[0]?.stateText).toBe('Approved by you');
  });

  it('takes back an approval with a later answer', () => {
    const job = new Job().version('clip-01', 1).final('approve');
    expect(job.now().files[0]?.stateText).toBe('Approved by you');
    expect(job.final('notes').now().files[0]?.stateText).toBe('Drafted');
  });
});

describe('a part with only rejected files', () => {
  it('is not made, while the job runs and after it', () => {
    const job = new Job()
      .plan([
        ['clip-01', 'The lighthouse', 10, 30],
        ['clip-02', 'The storm', 300, 330],
      ])
      .version('clip-01', 1)
      .version('clip-02', 1)
      .status('as_clip-02_v1', 'rejected');
    expect(job.now().files[1]?.stateText).toBe('Rejected');
    expect(job.now().headline).toBe('Making the clips: 1 of 2 drafted');
    job.end();
    expect(job.now().files[1]?.stateText).toBe('Dropped');
    expect(job.now().headline).toBe('Finished: 1 clip is ready');
  });
});

describe('the rows of a plan', () => {
  const rows = (...ids: string[]) =>
    ids.map((id, i): [string, string, number, number] => [id, `Clip ${id}`, i * 9, i * 9 + 9]);
  const ids = (model: NowModel) => model.files.map((part) => part.id);

  it('are finished files when the plan names no deliverables, whatever the versions are called', () => {
    const model = new Job()
      .plan(rows('a', 'b', 'c'))
      .version('pilot', 1)
      .now();
    expect(ids(model)).toEqual(['a', 'b', 'c', 'pilot']);
    expect(model.pieces).toEqual([]);
  });

  it('stay files when a new plan has new ids', () => {
    const job = new Job().plan(rows('a', 'b')).version('a', 1).plan(rows('c', 'd'));
    expect(ids(job.now())).toEqual(['c', 'd', 'a']);
    expect(job.now().pieces).toEqual([]);
  });

  it('come from every storyboard of the run', () => {
    const job = new Job().plan(rows('a', 'b'));
    job.plan(rows('c'), undefined, 'more');
    expect(ids(job.now())).toEqual(['a', 'b', 'c']);
  });
});

describe('delivered files', () => {
  it('count once per part, through every step between the version and the delivery', () => {
    const job = new Job()
      .plan([
        ['poster', 'Poster', 0, 1],
        ['card', 'Card', 0, 1],
      ])
      .version('poster', 1, 'image')
      .version('card', 1, 'image');
    for (const id of ['poster', 'card']) {
      for (const format of ['png', 'webp']) {
        const made = { tool: 'image.format', deterministic: true };
        job.file(`as_${id}_${format}`, 'image', { parents: [`as_${id}_v1`], made });
        job.deliver(`${id}-${format}`, `as_${id}_${format}`, 'image', format);
      }
    }
    const model = job.end().now();
    expect(model.headline).toBe('Finished: 2 pictures delivered');
    expect(states(model)).toEqual([
      ['poster', 'Delivered'],
      ['card', 'Delivered'],
    ]);
  });

  it('are files of their own when they are of another type than the part they were made from', () => {
    const job = new Job().version('clip-01', 1).version('clip-02', 1);
    job.deliver('clip-01', 'as_clip-01_v1').deliver('clip-02', 'as_clip-02_v1');
    job.deliver('cover', 'as_clip-01_v1', 'image', 'images');
    // A still may also ship under the name of its clip.
    job.deliver('clip-02', 'as_clip-02_v1', 'image', 'images');
    const model = job.end().now();
    expect(model.files.map((part) => [part.title, part.view?.record.type])).toEqual([
      ['Clip 01', 'video'],
      ['Clip 02', 'video'],
      ['Cover', 'image'],
      ['Clip 02 picture', 'image'],
    ]);
    expect(model.headline).toBe('Finished: 4 files delivered');
    expect(newsTexts(model)).toContain('Delivered 4 files');
  });

  it('leave out an archive', () => {
    const job = new Job().version('clip-01', 1).version('clip-02', 1);
    job.deliver('clip-01', 'as_clip-01_v1').deliver('clip-02', 'as_clip-02_v1');
    job.deliver('all-clips', 'as_source', 'other');
    expect(job.end().now().headline).toBe('Finished: 2 clips delivered');
  });
});

describe('a picked reference in a batch of clips', () => {
  it('changes neither the count nor the names of the clips', () => {
    const model = new Job()
      .plan([
        ['clip-01', 'The lighthouse', 10, 30],
        ['clip-02', 'The storm', 300, 330],
      ])
      .file('as_ref', 'image')
      .status('as_ref', 'picked')
      .version('clip-01', 1)
      .now();
    expect(model.headline).toBe('Making the clips: 1 of 2 drafted');
    expect(step(model, 'plan')).toBe('2 clips planned');
    expect(model.files.map((part) => part.number)).toEqual(['01', '02', null]);
  });

  const withStill = () =>
    new Job()
      .version('clip-01', 1)
      .version('clip-02', 1)
      .file('as_still', 'image')
      .status('as_still', 'picked')
      .review('as_clip-01_v1', 'pass', 7)
      .review('as_clip-02_v1', 'pass', 8);

  it('shows in the review step once it was judged, so its fix does not hide', () => {
    const job = withStill();
    expect(step(job.now(), 'review')).toBe('2 checked: 2 passed');
    const noted = withStill().note('as_still', 'Too dark.');
    for (const model of [job.review('as_still', 'fail', 3, 'Blurry.').now(), noted.now()]) {
      expect(model.steps.find((entry) => entry.id === 'review')).toMatchObject({
        status: 'now',
        text: '3 checked: 2 passed, 1 needs a fix',
        fixes: [{ title: model.files[2]?.title }],
      });
    }
  });

  it('is no clip in the news', () => {
    const job = withStill().review('as_still', 'fail', 3, 'Blurry.');
    expect(newsTexts(job.now())).toEqual([
      'Reviewed 3 files: 2 passed, 1 needs a fix',
      'Drafted 3 files',
    ]);
  });
});

describe('the files a run starts from', () => {
  const made = (tool: string) => ({ parents: [], made: { tool, deterministic: false } });
  const sources = (job: Job) =>
    job
      .now()
      .steps.find((entry) => entry.id === 'sources')
      ?.assets.map((asset) => asset.id);

  it('are those someone added or fetched, not those a tool made from nothing', () => {
    const job = new Job()
      .file('as_talk', 'video', made('asset.add'))
      .file('as_archive', 'video', made('source.get'))
      .file('as_song', 'audio', made('music.generate'))
      .version('clip-01', 1);
    expect(sources(job)).toEqual(['as_archive', 'as_talk']);
  });

  it('are not the result: a picked file with no slot or version is a part', () => {
    const job = new Job()
      .file('as_art', 'image', made('image.generate'))
      .status('as_art', 'picked');
    expect(job.now().headline).toBe('The picture is drafted');
    expect(sources(job)).toBeUndefined();
    // A file that another part was made from is a step on the way to it.
    job.file('as_film_v1', 'video', { parents: ['as_art'] });
    job.log.add('version.add', 'agent', { deliverable: 'film', version: 1, asset: 'as_film_v1' });
    expect(job.now().files.map((part) => part.id)).toEqual(['film']);
  });
});

describe('one video made of shots', () => {
  const planned = () =>
    new Job().plan(
      [
        ['s1', 'The pier', 0, 4],
        ['s2', 'The boat', 4, 9],
        ['s3', 'The name', 9, 12],
      ],
      [['film', 'The harbour film']],
    );

  it('follows the shots on a time line while the video is not made', () => {
    const model = planned().take('s1', 'as_pier', 'image').now();
    expect(model.layout).toBe('one');
    expect(model.strip).toBe(true);
    expect(model.files.map((part) => part.title)).toEqual(['The harbour film']);
    expect(model.pieces.map((part) => [part.title, part.stateText])).toEqual([
      ['The pier', 'Drafted'],
      ['The boat', 'Not started'],
      ['The name', 'Not started'],
    ]);
    expect(model.headline).toBe('Making the shots: 1 of 3 drafted');
    expect(model.steps.map((entry) => entry.name)).toEqual([
      'Plan',
      'Make the shots',
      'Put together: The harbour film',
      'Review',
      'Deliver',
    ]);
  });

  it('does not say a shot is missing once the video exists', () => {
    const model = planned().version('film', 1).now();
    expect(model.headline).toBe('The video is drafted');
    expect(model.pieces.map((part) => part.state)).toEqual(['inside', 'inside', 'inside']);
  });

  it('calls the rows of a sound its parts, since a sound has no shots', () => {
    const model = new Job()
      .plan(
        [
          ['intro', 'Welcome', 0, 4],
          ['talk', 'The talk', 4, 9],
        ],
        [['episode', 'Episode one']],
      )
      .take('intro', 'as_intro', 'audio')
      .now();
    expect(model.headline).toBe('Making the parts: 1 of 2 drafted');
  });

  it('stays one video when it comes in several sizes, with the shots of all of them', () => {
    const model = new Job()
      .plan(
        [
          ['s1', 'The pier', 0, 4],
          ['s2', 'The boat', 4, 9],
        ],
        [
          ['film-wide', 'Wide screen'],
          ['film-old', 'Older projector'],
        ],
      )
      .now();
    expect(model.layout).toBe('one');
    expect(model.files.map((part) => part.title)).toEqual(['Wide screen', 'Older projector']);
  });

  it('stays one video when a shorter loop is cut from it', () => {
    const model = new Job()
      .plan(
        [
          ['s1', 'The pier', 0, 15],
          ['s2', 'The boat', 15, 30],
        ],
        [
          ['reel', 'The reel', 28],
          ['loop', 'The loop', 6],
        ],
      )
      .now();
    expect(model).toMatchObject({ layout: 'one', strip: true });
  });

  it('is a grid with no shared time line when each file of a plan has shots of its own', () => {
    const shots = [0, 1, 2, 3, 4, 5].map((n): [string, string, number, number] => {
      return [`s${n}`, `Shot ${n}`, n * 5, n * 5 + 5];
    });
    const job = new Job().plan(shots, [
      ['promo-1', 'Pier promo', 10],
      ['promo-2', 'Boat promo', 10],
      ['promo-3', 'Gull promo', 10],
    ]);
    expect(job.now()).toMatchObject({ layout: 'many', strip: false });
    // Nobody can tell whose shots are in the first promo, so none reads as part of it yet.
    expect(job.version('promo-1', 1).now().pieces[5]?.stateText).toBe('Not started');
  });

  it('counts the shots, not a picked reference, while the video is not made', () => {
    const job = planned().file('as_ref', 'image').status('as_ref', 'picked');
    expect(job.now().headline).toBe('3 shots planned, none drafted yet');
    expect(job.now().pieces[0]?.stateText).toBe('Not started');
    expect(step(job.now(), 'files')).toBe('not drafted yet');
    job.take('s1', 'as_pier', 'image');
    expect(job.now().headline).toBe('Making the shots: 1 of 3 drafted');
    expect(job.version('film', 1).now().headline).toBe('The video is drafted');
  });

  it('says that the video was rejected, not that nothing is made', () => {
    const job = planned().version('film', 1).status('as_film_v1', 'rejected');
    expect(job.now().headline).toBe('The video was rejected');
  });

  it('is a grid when two plans each make a video of their own', () => {
    const model = new Job()
      .plan([['a1', 'The pier', 0, 4]], [['harbour', 'Harbour film']])
      .plan([['b1', 'The peak', 0, 4]], [['mountain', 'Mountain film']], 'second')
      .now();
    expect(model.layout).toBe('many');
  });

  it('has no time line when the shots overlap', () => {
    const model = new Job()
      .plan(
        [
          ['s1', 'The pier', 0, 6],
          ['s2', 'The boat', 4, 9],
        ],
        [['film', 'The harbour film']],
      )
      .now();
    expect(model.strip).toBe(false);
  });
});

describe('a set of pictures', () => {
  it('shows a grid with no time line, and the approval as the pass', () => {
    const job = new Job()
      .plan([
        ['poster', 'Poster', 0, 1],
        ['card', 'Invitation card', 0, 1],
      ])
      .version('poster', 1, 'image')
      .version('card', 1, 'image');
    expect(job.now()).toMatchObject({ layout: 'many', strip: false });
    expect(job.now().headline).toBe('Both pictures are drafted');
    job.log
      .add('gate.open', 'agent', { gate: 'final', title: 'Ship the pictures?', options: [] })
      .add('gate.resolve', 'user', { gate: 'final', answer: 'approve' });
    expect(states(job.now())).toEqual([
      ['poster', 'Approved by you'],
      ['card', 'Approved by you'],
    ]);
    expect(newsTexts(job.now())[0]).toBe('You approved: Ship the pictures?');
  });
});

describe('a run with no plan', () => {
  it('starts with nothing, then shows its takes, then its versions', () => {
    const job = new Job();
    expect(job.now()).toMatchObject({
      files: [],
      headline: 'The job has started. Nothing is made yet.',
    });
    job.take('jingle', 'as_jingle', 'audio');
    expect(states(job.now())).toEqual([['jingle', 'Drafted']]);
    expect(job.now().layout).toBe('one');
    job.version('spot', 1).version('spot-captions', 1, 'text');
    // The captions go with the spot: they are no finished file of their own.
    expect(states(job.now())).toEqual([['spot', 'Drafted']]);
    expect(job.now().pieces.map((part) => part.id)).toEqual(['jingle']);
  });
});

describe('what a part shows', () => {
  const contact = (count: number): Partial<AssetRecord> => ({
    parents: ['as_clip-01_v1'],
    made: { tool: 'frames.contact', settings: { count }, deterministic: true },
  });

  it('takes the middle frame of a contact sheet as the picture of a video', () => {
    const model = new Job().version('clip-01', 1).file('as_sheet', 'image', contact(6)).now();
    // Six frames are four on the first row and two on the second; the third is the middle one.
    expect(model.files[0]?.view?.sheet).toMatchObject({ columns: 4, rows: 2, column: 2, row: 0 });
  });

  it('shows the last file with a picture and says so when the newest has none', () => {
    const job = new Job().version('clip-01', 1).version('clip-01', 2, 'other');
    const [part] = job.now().files;
    expect(part?.view?.output.name).toBe('v1');
    expect(part?.viewNote).toContain('v2');
  });

  it('leaves out a file the page does not have', () => {
    const job = new Job().version('clip-01', 1);
    const model = buildNow({
      state: fold(job.log.events),
      events: job.log.events,
      assets: job.assets,
      hasFile: () => false,
    });
    expect(model.files[0]).toMatchObject({ state: 'drafted', view: null });
  });
});

describe('the tiles of the grid', () => {
  it('take the aspect the pictures share, and are square when they differ', () => {
    // 1080x1920 and 720x1282 are the same shape but for a pixel.
    expect(tileAspect([1080 / 1920, 720 / 1282])).toBe(9 / 16);
    expect(tileAspect([1080 / 1920, 1920 / 1080])).toBe(1);
    expect(tileAspect([])).toBe(1);
  });
});

describe('what waits on the user', () => {
  const job = () => new Job().version('clip-01', 1);

  it('names the open question', () => {
    const waiting = job();
    waiting.log.add('gate.open', 'agent', { gate: 'final', title: 'Ship it?', options: [] });
    expect(waiting.now()).toMatchObject({
      phase: 'waiting',
      headline: 'Waiting for your answer: Ship it?',
    });
  });

  it('says that the job is paused, and why, in the news', () => {
    const paused = job();
    paused.log.add('run.pause', 'user', { reason: 'lunch' });
    expect(paused.now()).toMatchObject({ phase: 'paused' });
    expect(newsTexts(paused.now())[0]).toBe('You paused the job: lunch');
  });

  it('asks again after the approved files changed, but not on a free job', () => {
    const changed = (budget: number) =>
      new Job(budget).version('clip-01', 1).final('approve').version('clip-01', 2).now().phase;
    expect(changed(5)).toBe('waiting');
    expect(changed(0)).toBe('working');
  });
});

describe('a finished run', () => {
  const finished = () =>
    new Job()
      .plan([
        ['clip-01', 'The lighthouse', 10, 30],
        ['clip-02', 'The storm', 300, 330],
        ['clip-03', 'The ferry', 100, 120],
      ])
      .version('clip-01', 1)
      .version('clip-02', 1)
      .review('as_clip-02_v1', 'fail', 4, 'Too dark.');

  it('shows the delivered copy of a clip, also when it ships under another name', () => {
    const job = finished().deliver('lighthouse-final', 'as_clip-01_v1');
    job.log.add('run.end', 'agent', {});
    const model = job.now();
    expect(model.phase).toBe('finished');
    expect(model.headline).toBe('Finished: 1 clip delivered');
    expect(states(model)).toEqual([
      ['clip-01', 'Delivered'],
      ['clip-02', 'Ready'],
      ['clip-03', 'Not made'],
    ]);
    expect(model.files[0]?.view?.record.id).toBe('as_lighthouse-final_reels_out');
  });

  it('never reads as failed, and drops the steps that did not happen', () => {
    const job = finished();
    job.log.add('run.end', 'agent', {});
    const model = job.now();
    expect(model.headline).toBe('Finished: 2 clips are ready');
    expect(model.files.some((part) => part.state === 'fix')).toBe(false);
    expect(model.steps.flatMap((entry) => entry.fixes)).toEqual([]);
    expect(model.steps.map((entry) => entry.id)).toEqual(['plan', 'files', 'review']);
  });
});
