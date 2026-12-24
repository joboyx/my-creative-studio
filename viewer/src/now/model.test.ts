import { describe, expect, it } from 'vitest';
import {
  type AssetRecord,
  type AssetType,
  type BlockBodyOf,
  type CheckVerdict,
  type EventDataOf,
  type PartName,
  type WorkOutcome,
  fold,
} from '../../../src/core/pure.js';
import { LogBuilder } from '../model/run-fixture.js';
import { clockText } from '../model/run-view.js';
import { type NowModel, buildNow } from './model.js';
import { tileAspect } from './parts.js';
import { quietText, spanText } from './work.js';

/*
 * A made-up job: a run log with one line per file, review and answer, and the asset records the
 * files get.
 */
class Job {
  readonly log = new LogBuilder();
  readonly assets: AssetRecord[] = [];

  constructor(budget_usd = 0, part_name?: PartName) {
    this.log.add('run.start', 'user', {
      title: 'Harbour job',
      size: 'standard',
      budget_usd,
      gates: 'checkpoints',
      ...(part_name === undefined ? {} : { part_name }),
    });
  }

  enters(data: EventDataOf<'stage.enter'>) {
    this.log.add('stage.enter', 'agent', data);
    return this;
  }

  storyboard(body: BlockBodyOf<'storyboard'>) {
    this.log.add('doc.put', 'agent', { block: 'storyboard', id: 'plan', body });
    return this;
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

  starts(work: string, data: Omit<EventDataOf<'work.start'>, 'work'>) {
    this.log.add('work.start', 'studio', { work, ...data });
    return this;
  }

  ends(work: string, outcome: WorkOutcome, reason?: string) {
    const data = { work, outcome, ...(reason === undefined ? {} : { reason }) };
    this.log.add('work.end', 'studio', data);
    return this;
  }

  shows(data: EventDataOf<'output.show'>) {
    this.log.add('output.show', 'agent', data);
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

describe('the work under way', () => {
  const job = () =>
    new Job()
      .plan([
        ['clip-01', 'The lighthouse', 10, 30],
        ['clip-02', 'The storm', 300, 330],
        ['clip-03', 'The ferry', 100, 120],
      ])
      .version('clip-01', 1);
  const part = (model: NowModel, id: string) => model.files.find((file) => file.id === id)!;
  const workOf = (model: NowModel) => model.work.map((line) => line.text);

  it('is named in plain words with its part and its start, several at once, and is no news', () => {
    const model = job()
      .starts('wk_1', { tool: 'video.cut', title: 'Cutting the clip', part: 'clip-03' })
      .starts('wk_2', { title: 'Writing the hooks' })
      .starts('wk_3', { title: 'Drawing a map', part: 'map-of-the-coast' })
      .now();

    expect(model.work).toMatchObject([
      { text: 'Cutting the clip for clip 03', since: '2026-01-05T09:05:00.000Z', tool: true },
      { text: 'Writing the hooks', tool: false },
      { text: 'Drawing a map for map-of-the-coast', tool: false },
    ]);
    expect(newsTexts(model)).toEqual(['Drafted clip 01']);
  });

  it('shows on its part next to the state, which does not change', () => {
    const model = job()
      .starts('wk_1', { title: 'Cutting the clip', part: 'clip-01' })
      .starts('wk_2', { title: 'Cutting the clip', part: 'clip-02' })
      .now();

    const working = { text: 'Working now', live: true };
    expect(part(model, 'clip-01')).toMatchObject({ state: 'drafted', work: working });
    expect(part(model, 'clip-01').stateText).toBe('Drafted');
    expect(part(model, 'clip-02')).toMatchObject({ state: 'todo', work: working });
    expect(part(model, 'clip-02').stateText).toBe('No file yet');
    expect(part(model, 'clip-03')).toMatchObject({ stateText: 'Not started', work: null });
    expect(model.headline).toBe('Making the clips: 1 of 3 drafted');
  });

  it('that ended well is gone, and says nothing more', () => {
    const model = job()
      .starts('wk_1', { title: 'Cutting the clip', part: 'clip-01' })
      .ends('wk_1', 'done')
      .starts('wk_2', { title: 'Cutting the clip', part: 'clip-01' })
      .ends('wk_2', 'dropped')
      .now();

    expect(model.work).toEqual([]);
    expect(part(model, 'clip-01').work).toBeNull();
    expect(newsTexts(model)).toEqual(['Drafted clip 01']);
  });

  it('that failed or died says so on its part and in the news, until something newer comes', () => {
    const broken = job()
      .starts('wk_1', { title: 'Cutting the clip', part: 'clip-01' })
      .starts('wk_2', { title: 'Cutting the clip', part: 'clip-02' })
      .ends('wk_1', 'failed', 'the disk is full')
      .ends('wk_2', 'lost', 'its process ended');
    const model = broken.now();

    expect(part(model, 'clip-01').work).toEqual({ text: 'Work failed', live: false });
    expect(part(model, 'clip-02').work).toEqual({ text: 'Work stopped', live: false });
    const lines = [
      'Cutting the clip for clip 01 failed: the disk is full',
      'Cutting the clip for clip 02 stopped: its process ended',
    ];
    expect(workOf(model)).toEqual(lines);
    expect(model.work.every((line) => line.since === null)).toBe(true);
    expect(model.news.slice(0, 2)).toMatchObject([
      { kind: 'warn', text: lines[1] },
      { kind: 'warn', text: lines[0] },
    ]);

    broken.starts('wk_3', { title: 'Cutting the clip', part: 'clip-01' }).version('clip-02', 1);
    const later = broken.now();
    expect(part(later, 'clip-01').work).toEqual({ text: 'Working now', live: true });
    expect(part(later, 'clip-02').work).toBeNull();
    expect(workOf(later)).toEqual(['Cutting the clip for clip 01']);
    expect(newsTexts(later)).toContain(lines[0]);
  });

  it('never shows on a run that ended', () => {
    const model = job()
      .starts('wk_1', { title: 'Cutting the clip', part: 'clip-01' })
      .starts('wk_2', { title: 'Cutting the clip', part: 'clip-02' })
      .ends('wk_2', 'failed', 'the disk is full')
      .end()
      .now();

    expect(model.work).toEqual([]);
    expect(model.files.every((file) => file.work === null)).toBe(true);
  });
});

describe('a quiet run', () => {
  const at = Date.parse('2026-01-05T09:00:00.000Z');
  const minutes = (n: number) => at + n * 60_000;
  const tool = (id: string, title: string) => ({
    ...{ id, text: title, tool: true },
    since: '2026-01-05T09:02:00.000Z',
  });
  const hand = { ...tool('wk_9', 'Writing the hooks'), tool: false };
  const since = '2026-01-05T09:00:00.000Z';

  it('says for how long nothing new came, from the limit on', () => {
    expect(quietText(since, [], minutes(14.9), 15)).toBeNull();
    expect(quietText(since, [hand], minutes(15), 15)).toBe('Nothing new for 15 min.');
    expect(quietText(since, [], minutes(125), 15)).toBe('Nothing new for 2 h 5 min.');
    expect(quietText(since, [], minutes(500), 0)).toBeNull();
  });

  it('says that a tool still runs, and since when', () => {
    const from = clockText('2026-01-05T09:02:00.000Z');
    const render = tool('wk_1', 'Rendering clip 03');
    expect(quietText(since, [render, hand], minutes(20), 15)).toBe(
      `Nothing new for 20 min. “Rendering clip 03” still runs, since ${from}.`,
    );
    expect(quietText(since, [render, tool('wk_2', 'Mixing')], minutes(20), 15)).toBe(
      `Nothing new for 20 min. 2 tools still run, the first since ${from}.`,
    );
  });

  it('counts from the last line of the log, and only while the job goes on by itself', () => {
    const working = () => new Job().version('clip-01', 1);
    expect(working().now().quietSince).toBe('2026-01-05T09:03:00.000Z');

    const paused = working();
    paused.log.add('run.pause', 'user', {});
    const waiting = working();
    waiting.log.add('gate.open', 'agent', { gate: 'final', title: 'Ship it?', options: [] });
    const stopped = working();
    stopped.log.add('run.stop', 'user', {});
    for (const job of [paused, waiting, stopped, working().end()]) {
      expect(job.now().quietSince).toBeNull();
    }
  });
});

describe('the clock of the work', () => {
  it('reads in seconds first, then in minutes and hours', () => {
    expect([0, 14_900, 134_000, 3_900_000].map(spanText)).toEqual([
      ...['0 s', '14 s', '2 min 14 s', '1 h 5 min'],
    ]);
    // The clock of the phone can be behind the clock of the studio.
    expect(spanText(-3000)).toBe('0 s');
  });
});

describe('an early result', () => {
  const job = () =>
    new Job()
      .plan([
        ['clip-01', 'The lighthouse', 10, 30],
        ['clip-02', 'The storm', 300, 330],
      ])
      .version('clip-01', 1)
      .file('as_still', 'image');

  it('is the picture of its part until the part has a file of its own', () => {
    const shown = job().shows({ asset: 'as_still', part: 'clip-02', title: 'First look' });
    const early = shown.now().files[1]!;

    expect(early).toMatchObject({ state: 'todo', stateText: 'No file yet', outputs: [] });
    expect(early.view?.record.id).toBe('as_still');
    expect(early.viewNote).toContain('early result');

    const own = shown.version('clip-02', 1).now().files[1]!;
    expect(own.view?.record.id).toBe('as_clip-02_v1');
    expect(own.viewNote).toBeNull();
  });

  it('is in the news and under the step that makes its part, and counts as no file', () => {
    const model = job().shows({ asset: 'as_still', part: 'clip-02', title: 'First look' }).now();

    expect(model.news[0]).toMatchObject({
      text: 'Early result for clip 02: First look',
      record: { id: 'as_still' },
    });
    const files = model.steps.find((entry) => entry.id === 'files')!;
    expect(files.assets[0]?.id).toBe('as_still');
    expect(files.text).toBe('1 of 2 drafted');
  });

  it('can be a text, which is a line in the news and in the step', () => {
    const model = job()
      .shows({ text: 'Hook: nobody lights this lamp', part: 'clip-02' })
      .shows({ text: 'The order: storm, then lighthouse', title: 'Order' })
      .shows({ text: 'A map', part: 'no-such-part' })
      .now();

    expect(newsTexts(model).slice(0, 3)).toEqual([
      'Early result for no-such-part: A map',
      'Early result: Order: The order: storm, then lighthouse',
      'Early result for clip 02: Hook: nobody lights this lamp',
    ]);
    expect(model.steps.flatMap((entry) => entry.texts)).toHaveLength(3);
    expect(model.steps.find((entry) => entry.id === 'files')?.texts).toContain(
      'Hook: nobody lights this lamp',
    );
  });
});

describe('the words of the workflow', () => {
  const scene = { one: 'scene', many: 'scenes' };
  const film = (part?: PartName) =>
    new Job(0, part).storyboard({
      rows: [
        { id: 'harbour', title: 'The harbour', in_s: 0, out_s: 6 },
        { id: 'chase', title: 'The boy runs', in_s: 6, out_s: 11 },
      ],
      deliverables: [{ id: 'film', title: 'The last ferry', length_s: 11 }],
    });

  it('name the parts whose ids have no word of their own', () => {
    const model = film(scene).now();
    expect(model.headline).toBe('2 scenes planned, none drafted yet');
    expect(model.pieceNoun).toEqual(scene);
    expect(step(model, 'plan')).toBe('2 scenes planned');
    expect(film().now().pieceNoun).toEqual({ one: 'shot', many: 'shots' });
  });

  it('name the slots of a job with no plan, and never a finished file', () => {
    const job = new Job(0, scene).take('harbour', 'as_one', 'image');
    expect(job.now().fileNoun).toEqual(scene);
    job.version('film', 1);
    expect(job.now().fileNoun).toEqual({ one: 'video', many: 'videos' });
    expect(job.now().pieceNoun).toEqual(scene);
  });

  it('give way to the word of numbered ids', () => {
    const job = new Job(0, { one: 'cut', many: 'cuts' }).plan([
      ['clip-01', 'The lighthouse', 10, 30],
      ['clip-02', 'The storm', 300, 330],
    ]);
    expect(job.now().fileNoun).toEqual({ one: 'clip', many: 'clips' });
  });

  it('say which step the job is at and what the user sees from it, until the job is over', () => {
    const words = { name: 'Make the scenes', expect: 'each scene as soon as it is made' };
    const job = film(scene).enters({ stage: 'W3', ...words });
    expect(job.now().now).toEqual(words);
    expect(job.end().now().now).toBeNull();
    expect(film().enters({ stage: 'W3' }).now().now).toBeNull();
  });

  it('put the reason for a step with nothing to show in the news', () => {
    const job = film(scene)
      .enters({ stage: 'W3', name: 'Make the scenes' })
      .enters({ stage: 'W4', nothing_to_show: 'You sent the scenes yourself' });
    expect(newsTexts(job.now())).toEqual([
      'Nothing to show from “Make the scenes”: You sent the scenes yourself',
    ]);
  });
});

describe('parts with no times', () => {
  it('are a set of pictures, each a file of its own, with no time line', () => {
    const model = new Job(0, { one: 'picture', many: 'pictures' })
      .storyboard({
        rows: [
          { id: 'poster', title: 'The poster' },
          { id: 'post', title: 'The post' },
        ],
      })
      .version('poster', 1, 'image')
      .now();
    expect(states(model)).toEqual([
      ['poster', 'Drafted'],
      ['post', 'Not started'],
    ]);
    expect(model.files.map((part) => [part.startS, part.endS])).toEqual([
      [null, null],
      [null, null],
    ]);
    expect(model.strip).toBe(false);
    expect(model.headline).toBe('Making the pictures: 1 of 2 drafted');
  });
});

describe('several finished files with parts of their own', () => {
  const job = () =>
    new Job().storyboard({
      rows: [
        { id: 'pool', title: 'The empty pool', in_s: 0, out_s: 8, deliverable: 'video' },
        { id: 'dive', title: 'The dive', in_s: 8, out_s: 10, deliverable: 'video' },
        { id: 'splash', title: 'The splash', deliverable: 'teaser' },
        { id: 'logo', title: 'The logo' },
      ],
      deliverables: [
        { id: 'video', title: 'Low Tide, the video', length_s: 10 },
        { id: 'teaser', title: 'Low Tide, the teaser', length_s: 6 },
      ],
    });
  const groups = (model: NowModel) =>
    model.groups.map(({ file, pieces, strip }) => [file?.id, pieces.map((part) => part.id), strip]);

  it('show the parts with their file, on a time line when they have times', () => {
    const model = job().now();
    expect(model.layout).toBe('many');
    expect(groups(model)).toEqual([
      ['video', ['pool', 'dive'], true],
      ['teaser', ['splash'], false],
      [undefined, ['logo'], false],
    ]);
  });

  it('count a part as made once its own file is', () => {
    const model = job().version('video', 1).now();
    expect(model.pieces.map((part) => [part.id, part.state])).toEqual([
      ['pool', 'inside'],
      ['dive', 'inside'],
      ['splash', 'todo'],
      ['logo', 'todo'],
    ]);
  });

  it('show in one list when the rows name no file, or all the same one', () => {
    const rows = [{ id: 'pool', title: 'The empty pool' }];
    const deliverables = [
      { id: 'wide', title: 'Wide', length_s: 10 },
      { id: 'tall', title: 'Tall', length_s: 10 },
    ];
    expect(new Job().storyboard({ rows, deliverables }).now().groups).toEqual([]);
    const named = rows.map((row) => ({ ...row, deliverable: 'wide' }));
    expect(new Job().storyboard({ rows: named, deliverables }).now().groups).toEqual([]);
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

describe('the plan examples of the shipped workflows', () => {
  const texts = Object.entries(
    import.meta.glob<string>('../../../workflows/*.md', {
      query: '?raw',
      import: 'default',
      eager: true,
    }),
  ).flatMap(([path, text]) => {
    const name = /([^/]+)\.md$/.exec(path)![1]!;
    return name === 'README' ? [] : [{ name, text }];
  });

  it('are 15', () => {
    expect(texts).toHaveLength(15);
  });

  it.each(texts)('call the parts of $name what its header calls them', ({ text }) => {
    const [, one, many] = /^part: \[(.+), (.+)\]$/m.exec(text)!;
    const plan = [...text.matchAll(/^```json\n([\s\S]*?)^```$/gm)].find((match) =>
      match[1]!.includes('"rows"'),
    )![1]!;
    const body = JSON.parse(plan) as BlockBodyOf<'storyboard'>;
    const model = new Job(0, { one: one!, many: many! }).storyboard(body).now();
    expect(body.deliverables === undefined ? model.fileNoun : model.pieceNoun).toEqual({
      one,
      many,
    });
    const count = body.rows.length;
    expect(model.headline).toContain(`${count} ${count === 1 ? one : many} planned, `);
  });
});
