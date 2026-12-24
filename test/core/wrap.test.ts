import { describe, expect, it } from 'vitest';
import {
  type AssetRecord,
  type KnownEvent,
  durationText,
  filterLibrary,
  fold,
  libraryRuns,
  wrapMarkdown,
  wrapReport,
} from '../../src/core/pure.js';
import { ev } from './builders.js';

/*
 * The wrap report and the library view, computed from logs alone.
 */

function record(id: string, overrides: Partial<AssetRecord> = {}): AssetRecord {
  return {
    v: 1,
    id,
    path: `assets/test/${id}.mp4`,
    type: 'video',
    hash: `sha256:${'ab'.repeat(32)}`,
    parents: [],
    made: { tool: 'video.cut', deterministic: true, settings: { encoder: 'h264_videotoolbox' } },
    cost_usd: 0,
    rights: {
      source: 'https://example.org/talk',
      licence: 'CC-BY-4.0',
      ai_made: false,
      people: [],
    },
    ...overrides,
  };
}

const at = (second: number) => ({ at: `2026-12-01T10:00:${String(second).padStart(2, '0')}.000Z` });

/**
 * An ended clips run: W3 for 10 s, W5 for 20 s, one paid take settled and one released, a
 * version that failed a reviewer check and then passed, a user note, and one delivered file.
 */
function endedRun(): { events: KnownEvent[]; assets: AssetRecord[] } {
  const events: KnownEvent[] = [
    ev(
      'run.start',
      { title: 'Talk clips', size: 'standard', budget_usd: 5, gates: 'steer', workflow: 'clips' },
      { by: 'user', ...at(0) },
    ),
    ev('stage.enter', { stage: 'W3' }, at(1)),
    ev('spend.reserve', { call: 'c1', provider: 'fal', usd: 0.8 }, at(2)),
    ev('spend.settle', { call: 'c1', usd: 0.5 }, at(3)),
    ev('spend.reserve', { call: 'c2', provider: 'fal', usd: 0.8 }, at(4)),
    ev('spend.release', { call: 'c2' }, at(5)),
    ev('asset.add', { asset: 'as_take' }, { by: 'studio', ...at(6) }),
    ev('version.add', { deliverable: 'clip-1', version: 1, asset: 'as_take' }, at(7)),
    ev('stage.enter', { stage: 'W5' }, at(11)),
    ev(
      'check',
      {
        id: 'ck_review',
        asset: 'as_take',
        kind: 'reviewed',
        name: 'reviewer',
        verdict: 'fail',
        evidence: 'Captions cover the face',
      },
      at(12),
    ),
    ev(
      'note.add',
      { note: 'nt_hook', asset: 'as_take', text: 'The hook is slow' },
      {
        by: 'user',
        ...at(13),
      },
    ),
    ev(
      'check',
      { id: 'ck_review', asset: 'as_take', kind: 'reviewed', name: 'reviewer', verdict: 'pass' },
      at(20),
    ),
    ev('stage.enter', { stage: 'W6' }, at(31)),
    ev(
      'asset.add',
      { asset: 'as_final', deliver: { platform: 'tiktok', deliverable: 'clip-1' } },
      { by: 'studio', ...at(32) },
    ),
    ev('run.end', {}, at(40)),
  ];
  const assets = [
    record('as_take', {
      made: {
        tool: 'video.generate',
        provider: 'fal',
        model: 'wan-2.2',
        deterministic: false,
        settings: { device: 'mps' },
      },
      rights: { source: null, licence: 'generated', ai_made: true, people: [] },
    }),
    // A delivered file keeps the rights of the take it was made from.
    record('as_final', {
      path: 'deliver/tiktok/clip-1.mp4',
      parents: ['as_take'],
      rights: { source: null, licence: 'generated', ai_made: true, people: [] },
    }),
  ];
  return { events, assets };
}

describe('wrapReport', () => {
  it('sums spend per provider, time per stage, tools, rights and the delivered files', () => {
    const { events, assets } = endedRun();

    const report = wrapReport({ state: fold(events), events, assets });

    expect(report).toMatchObject({
      run: 'r1',
      title: 'Talk clips',
      workflow: 'clips',
      state: 'ended',
      seconds: 40,
      spend: {
        budget_usd: 5,
        reserved_usd: 1.6,
        settled_usd: 0.5,
        open_usd: 0,
        providers: [
          { provider: 'fal', calls: 2, reserved_usd: 1.6, settled_usd: 0.5, released: 1 },
        ],
      },
      stages: [
        { stage: 'W3', seconds: 10 },
        { stage: 'W5', seconds: 20 },
        { stage: 'W6', seconds: 9 },
      ],
      tools: [
        { tool: 'video.cut', assets: 1, encoders: ['h264_videotoolbox'], devices: [] },
        { tool: 'video.generate', assets: 1, devices: ['mps'], models: ['wan-2.2'] },
      ],
      checks: { pass: 1, fail: 0, not_run: 0, fixed: 1 },
      review: { notes: 1, versions: { 'clip-1': 1 } },
      rights: { files: 1, ai_made: 1, licences: [{ licence: 'generated', files: 1 }] },
      delivered: [
        {
          deliverable: 'clip-1',
          platform: 'tiktok',
          path: 'deliver/tiktok/clip-1.mp4',
          licence: 'generated',
          ai_made: true,
        },
      ],
      lessons: {
        recorded: [],
        proposed: [
          { from: { kind: 'note', note: 'nt_hook' }, about: 'review note: The hook is slow' },
          {
            from: { kind: 'check', check: 'ck_review' },
            about: 'reviewer finding, fixed later: reviewer: Captions cover the face',
          },
        ],
      },
    });
  });

  it('proposes nothing for a check that did not run, and drops a proposal once it is learned', () => {
    const { events, assets } = endedRun();
    events.splice(
      -1,
      0,
      ev('check', { id: 'ck_spell', kind: 'measured', name: 'spelling', verdict: 'not_run' }),
      ev('lesson.add', {
        lesson: 'ls_0a1b2c3d',
        note: 'gotchas/clips',
        layer: 'project',
        text: 'Open on the strongest line',
        from: { kind: 'note', note: 'nt_hook' },
      }),
    );

    const report = wrapReport({ state: fold(events), events, assets });

    expect(report.lessons).toMatchObject({
      recorded: [{ lesson: 'ls_0a1b2c3d', text: 'Open on the strongest line', promoted: false }],
      proposed: [{ from: { kind: 'check', check: 'ck_review' } }],
    });
  });

  it('counts a check fixed in a later version and the review rounds as the user saw them', () => {
    const open = (second: number) =>
      ev(
        'gate.open',
        { gate: 'final', title: 'Deliver?', options: [] },
        { by: 'agent', ...at(second) },
      );
    const answer = (second: number, value: string) =>
      ev('gate.resolve', { gate: 'final', answer: value }, { by: 'user', ...at(second) });
    const duration = (second: number, id: string, asset: string, verdict: 'pass' | 'fail') =>
      ev(
        'check',
        {
          id,
          asset,
          kind: 'measured',
          name: 'duration',
          verdict,
          evidence: 'the clip is 22.1 s; within one frame (0.033 s)',
        },
        at(second),
      );
    const events: KnownEvent[] = [
      ev(
        'run.start',
        { title: 'Talk clips', size: 'standard', budget_usd: 0, gates: 'checkpoints' },
        { by: 'user', ...at(0) },
      ),
      ev('asset.add', { asset: 'as_v1' }, { by: 'studio', ...at(1) }),
      duration(2, 'ck_v1', 'as_v1', 'fail'),
      ev('version.add', { deliverable: 'clip-1', version: 1, asset: 'as_v1' }, at(3)),
      ev('asset.add', { asset: 'as_v2' }, { by: 'studio', ...at(4) }),
      duration(5, 'ck_v2', 'as_v2', 'pass'),
      ev('version.add', { deliverable: 'clip-1', version: 2, asset: 'as_v2' }, at(6)),
      open(7),
      ev(
        'note.add',
        { note: 'nt_start', asset: 'as_v2', text: 'Start later' },
        {
          by: 'user',
          ...at(8),
        },
      ),
      answer(9, 'notes'),
      ev('note.answer', { note: 'nt_start', text: 'It starts on the first word' }, at(10)),
      open(11),
      answer(12, 'approve'),
      open(13),
      answer(14, 'accept-not-run'),
      ev('run.end', {}, at(15)),
    ];
    const assets = [record('as_v1'), record('as_v2')];

    const report = wrapReport({ state: fold(events), events, assets });
    const markdown = wrapMarkdown(report);

    expect(report.checks).toMatchObject({ fail: 1, pass: 1, fixed: 1, accepted_not_run: true });
    expect(report.review).toMatchObject({ rounds: 2, notes: 1, answered: 1 });
    expect(markdown).toContain(
      'Checks: 1 pass, 1 fail, 0 not run; 1 fixed after a failure; the user accepted the checks that did not run.',
    );
    expect(markdown).toContain(
      'Review: 2 final gate rounds, 1 note (1 answered, 0 addressed in a later version).',
    );
    expect(report.lessons.proposed).toContainEqual({
      from: { kind: 'check', check: 'ck_v1' },
      about: 'check failed, fixed later: duration: the clip is 22.1 s; within one frame (0.033 s)',
    });
  });

  it('names the failed and not-run checks that block nothing apart from the ones that block', () => {
    const check = (
      second: number,
      id: string,
      asset: string,
      name: string,
      verdict: 'pass' | 'fail' | 'not_run',
    ) => ev('check', { id, asset, kind: 'measured', name, verdict }, at(second));
    const events: KnownEvent[] = [
      ev(
        'run.start',
        { title: 'Stream clips', size: 'quick', budget_usd: 0, gates: 'autopilot' },
        { by: 'user', ...at(0) },
      ),
      ev('asset.add', { asset: 'as_src' }, { by: 'studio', ...at(1) }),
      ev('asset.add', { asset: 'as_text' }, { by: 'studio', ...at(2) }),
      // Information only: a transcript that is not picked, and a source.
      check(3, 'ck_text', 'as_text', 'covers-source', 'fail'),
      check(4, 'ck_src', 'as_src', 'audio', 'not_run'),
      ev('asset.add', { asset: 'as_v1' }, { by: 'studio', ...at(5) }),
      ev('version.add', { deliverable: 'clip-1', version: 1, asset: 'as_v1' }, at(6)),
      check(7, 'ck_v1', 'as_v1', 'duration', 'fail'),
      ev('asset.add', { asset: 'as_cut' }, { by: 'studio', ...at(8) }),
      ev('version.add', { deliverable: 'clip-2', version: 1, asset: 'as_cut' }, at(9)),
      check(10, 'ck_cut', 'as_cut', 'loudness', 'fail'),
      check(11, 'ck_cut_ok', 'as_cut', 'duration', 'pass'),
      // A rejected version ships nowhere, so its failed check blocks nothing either.
      ev('asset.status', { asset: 'as_cut', status: 'rejected' }, { by: 'user', ...at(12) }),
    ];

    const report = wrapReport({ state: fold(events), events, assets: [] });

    expect(report.checks).toMatchObject({
      pass: 1,
      fail: 3,
      not_run: 1,
      information_only: { pass: 1, fail: 2, not_run: 1 },
    });
    expect(wrapMarkdown(report)).toContain(
      'Checks: 1 pass, 3 fail (2 information only), 1 not run (1 information only); 0 fixed after a failure.',
    );
  });

  it('counts one round when the user approves at once, and none before the final gate', () => {
    const start = ev(
      'run.start',
      { title: 'One round', size: 'standard', budget_usd: 0, gates: 'checkpoints' },
      { by: 'user', ...at(0) },
    );
    const opened = ev(
      'gate.open',
      { gate: 'final', title: 'Deliver?', options: [] },
      { by: 'agent', ...at(1) },
    );
    const approved = ev(
      'gate.resolve',
      { gate: 'final', answer: 'approve' },
      { by: 'user', ...at(2) },
    );
    const rounds = (events: KnownEvent[]) =>
      wrapReport({ state: fold(events), events, assets: [] }).review.rounds;

    expect([rounds([start]), rounds([start, opened, approved])]).toEqual([0, 1]);
    expect(
      wrapMarkdown(wrapReport({ state: fold([start]), events: [start], assets: [] })),
    ).toContain('Review: 0 final gate rounds, 0 notes');
  });

  it('counts the reviewer rounds and findings recorded as reviewed checks', () => {
    const reviewed = (
      second: number,
      id: string,
      asset: string,
      verdict: 'pass' | 'fail' | 'not_run',
    ) =>
      ev(
        'check',
        { id, asset, kind: 'reviewed', name: 'reviewer', verdict, evidence: `Round ${id}` },
        at(second),
      );
    const version = (second: number, deliverable: string, number: number, asset: string) => [
      ev('asset.add', { asset }, { by: 'studio', ...at(second) }),
      ev('version.add', { deliverable, version: number, asset }, at(second)),
    ];
    const events: KnownEvent[] = [
      ev(
        'run.start',
        { title: 'Reviewed clips', size: 'standard', budget_usd: 0, gates: 'checkpoints' },
        { by: 'user', ...at(0) },
      ),
      // clip-1: the reviewer sends v1 and v2 back, and passes v3: three rounds, two findings.
      ...version(1, 'clip-1', 1, 'as_c1v1'),
      reviewed(2, 'ck_1', 'as_c1v1', 'fail'),
      ...version(3, 'clip-1', 2, 'as_c1v2'),
      reviewed(4, 'ck_2', 'as_c1v2', 'fail'),
      ...version(5, 'clip-1', 3, 'as_c1v3'),
      reviewed(6, 'ck_3', 'as_c1v3', 'pass'),
      // clip-2 passes at once; clip-3 had no reviewer, which is no review.
      ...version(7, 'clip-2', 1, 'as_c2v1'),
      reviewed(8, 'ck_4', 'as_c2v1', 'pass'),
      ...version(9, 'clip-3', 1, 'as_c3v1'),
      reviewed(10, 'ck_5', 'as_c3v1', 'not_run'),
      ev(
        'gate.open',
        { gate: 'final', title: 'Approve?', options: [] },
        { by: 'agent', ...at(11) },
      ),
      ev('gate.resolve', { gate: 'final', answer: 'approve' }, { by: 'user', ...at(12) }),
    ];

    const report = wrapReport({ state: fold(events), events, assets: [] });

    expect(report.review).toMatchObject({
      rounds: 1,
      notes: 0,
      reviewer: { rounds: 3, findings: 2, fixed: 2 },
    });
    expect(wrapMarkdown(report)).toContain(
      'Review: 3 reviewer rounds with 2 findings (2 fixed); 1 final gate round, 0 notes',
    );
  });

  it('counts one file for several platforms as delivered for each, per deliverable', () => {
    const rows = ['clip-1', 'clip-2', 'clip-3'].map((id, index) => ({
      id,
      title: `Clip ${index + 1}`,
      in_s: index * 30,
      out_s: index * 30 + 20,
      hook: 'A claim',
      why: 'Opens',
    }));
    const deliver = (asset: string, deliverable: string, platforms: string[]) =>
      ev('asset.add', {
        asset,
        deliver: {
          platform: [...platforms].sort().join('+'),
          deliverable,
          ...(platforms.length > 1 ? { platforms } : {}),
        },
      });
    const events: KnownEvent[] = [
      ev(
        'run.start',
        { title: 'Clips', size: 'quick', budget_usd: 0, gates: 'checkpoints' },
        { by: 'user', ...at(0) },
      ),
      ev('doc.put', {
        block: 'brief',
        id: 'brief',
        body: { goal: 'Three clips', platforms: ['tiktok', 'reels', 'shorts'] },
      }),
      ev('doc.put', { block: 'storyboard', id: 'plan', body: { rows } }),
      ev('gate.open', { gate: 'storyboard', title: 'Cut these?', options: ['approve'] }),
      ev('gate.resolve', { gate: 'storyboard', answer: 'approve' }, { by: 'user' }),
      // One file serves all three platforms.
      deliver('as_one', 'clip-1', ['tiktok', 'reels', 'shorts']),
      // Two files: one for tiktok and reels, one for shorts.
      deliver('as_two', 'clip-2', ['tiktok', 'reels']),
      deliver('as_three', 'clip-2', ['shorts']),
      // Only tiktok and reels: nothing was exported for shorts.
      deliver('as_four', 'clip-3', ['tiktok', 'reels']),
    ];

    const report = wrapReport({ state: fold(events), events, assets: [] });
    const markdown = wrapMarkdown(report);

    expect(report.promise).toMatchObject({ finished: 3, delivered: 3, missing: 0 });
    expect(report.promise.items.map((item) => [item.state, item.not_exported])).toEqual([
      ['delivered', []],
      ['delivered', []],
      ['delivered', ['shorts']],
    ]);
    expect(report.promise.items.map((item) => [item.deliverable, item.files.length])).toEqual([
      ['clip-1', 1],
      ['clip-2', 2],
      ['clip-3', 1],
    ]);
    expect(
      markdown
        .split('\n')
        .filter((line) => line.startsWith('| Clip') || / of \d+ finished, /.test(line)),
    ).toEqual([
      '| Clip 1 | tiktok, reels, shorts | 20 s | deliver/reels+shorts+tiktok/clip-1 |',
      '| Clip 2 | tiktok, reels, shorts | 20 s | deliver/reels+tiktok/clip-2 for tiktok, reels; deliver/shorts/clip-2 for shorts |',
      '| Clip 3 | tiktok, reels, shorts | 20 s | deliver/reels+tiktok/clip-3; not exported for shorts |',
      '3 of 3 finished, 3 exported for a platform.',
    ]);
    expect(report.delivered.find((file) => file.asset === 'as_one')?.platforms).toEqual([
      'tiktok',
      'reels',
      'shorts',
    ]);
  });

  it('renders the report as Markdown with a section per part', () => {
    const { events, assets } = endedRun();

    const markdown = wrapMarkdown(wrapReport({ state: fold(events), events, assets }));

    expect(markdown).toContain('# Wrap: Talk clips');
    expect(markdown).toContain('| fal | 2 | $1.60 | $0.50 |');
    expect(markdown).toContain('- review note: The hook is slow (nt_hook)');
    expect(markdown).toContain('1 delivered file, 1 AI-made. Licences: generated (1).');
  });

  it('holds the reel and its loop against what was delivered, not the shots of the storyboard', () => {
    const beats = [
      { id: 'hook', title: 'Hook', in_s: 0, out_s: 5, hook: 'A claim', why: 'Opens' },
      { id: 'demo', title: 'The demo', in_s: 5, out_s: 40, hook: 'Proof', why: 'Shows it' },
    ];
    const run = (storyboard: Record<string, unknown>): KnownEvent[] => [
      ev(
        'run.start',
        { title: 'Demo reel', size: 'quick', budget_usd: 0, gates: 'checkpoints' },
        { by: 'user', ...at(0) },
      ),
      ev('doc.put', { block: 'storyboard', id: 'plan', body: { rows: beats, ...storyboard } }),
      ev('gate.open', { gate: 'storyboard', title: 'Make the reel?', options: ['approve'] }),
      ev('gate.resolve', { gate: 'storyboard', answer: 'approve' }, { by: 'user' }),
      ev('asset.add', { asset: 'as_reel', deliver: { platform: 'master', deliverable: 'reel' } }),
      ev('asset.add', { asset: 'as_loop', deliver: { platform: 'master', deliverable: 'loop' } }),
    ];
    const promise = (events: KnownEvent[]) =>
      wrapMarkdown(wrapReport({ state: fold(events), events, assets: [] }))
        .split('\n')
        .filter((line) => line.startsWith('| ') || / of \d+ finished, /.test(line))
        .slice(2, 5);

    const named = run({
      deliverables: [
        { id: 'reel', title: 'Full reel', length_s: 40 },
        { id: 'loop', title: 'Hero loop', length_s: 12 },
      ],
    });

    expect(promise(named)).toEqual([
      '| Full reel | any | 40 s | deliver/master/reel |',
      '| Hero loop | any | 12 s | deliver/master/loop |',
      '2 of 2 finished, 2 exported for a platform.',
    ]);
    expect(promise(run({}))).toEqual([
      '| reel | master | not in the plan | deliver/master/reel |',
      '| loop | master | not in the plan | deliver/master/loop |',
      '2 of 2 finished, 2 exported for a platform. The approved plan lists shots and names no deliverables, so these are the files the run delivered.',
    ]);
    // Two pictures: files of the plan with no length of their own.
    const pictures = [
      { id: 'reel', title: 'The poster' },
      { id: 'loop', title: 'The post' },
    ];
    expect(promise(run({ rows: pictures }))).toEqual([
      '| The poster | any | in the plan | deliver/master/reel |',
      '| The post | any | in the plan | deliver/master/loop |',
      '2 of 2 finished, 2 exported for a platform.',
    ]);
  });

  it('shows a superseded delivery as superseded, at its moved path, out of the rights count', () => {
    const { events, assets } = endedRun();
    const moved = 'deliver/superseded/clip-1.as_final.mp4';
    events.splice(
      events.length - 1,
      0,
      ev(
        'asset.add',
        {
          asset: 'as_final2',
          deliver: { platform: 'tiktok', deliverable: 'clip-1' },
          supersedes: { asset: 'as_final', path: moved },
        },
        { by: 'studio', ...at(35) },
      ),
    );
    assets.push(
      record('as_final2', {
        path: 'assets/deliver.platform/as_final2.mp4',
        rights: { source: null, licence: 'CC0-1.0', ai_made: false, people: [] },
      }),
    );

    const report = wrapReport({ state: fold(events), events, assets });
    const markdown = wrapMarkdown(report);

    expect(report.delivered.map((file) => [file.path, file.superseded_by])).toEqual([
      [moved, 'as_final2'],
      ['deliver/tiktok/clip-1.mp4', null],
    ]);
    expect(report.rights).toMatchObject({
      files: 1,
      ai_made: 0,
      licences: [{ licence: 'CC0-1.0', files: 1 }],
    });
    expect(markdown).toContain(`| ~~${moved}~~ superseded by as_final2, not delivered | video |`);
    expect(markdown).toContain('| deliver/tiktok/clip-1.mp4 | video | CC0-1.0 |');
  });
});

describe('durationText', () => {
  it('shows tenths under 10 s and whole units above', () => {
    expect([durationText(0.42), durationText(42), durationText(3725)]).toEqual([
      '0.4 s',
      '42 s',
      '1 h 02 min',
    ]);
  });
});

describe('libraryRuns and filterLibrary', () => {
  it('picks the delivered file as the poster and reads the AI-made flag from it', () => {
    const { events, assets } = endedRun();

    const [entry] = libraryRuns(events, assets, { key: 'k1', name: 'talks' });

    expect(entry).toMatchObject({
      project: { key: 'k1', name: 'talks' },
      run: 'r1',
      state: 'ended',
      ended_at: '2026-12-01T10:00:40.000Z',
      ai_made: true,
      settled_usd: 0.5,
      delivered: 1,
      poster: { id: 'as_final', role: 'delivered' },
      assets: [
        { id: 'as_final', role: 'delivered', label: 'clip-1' },
        { id: 'as_take', role: 'version', label: 'clip-1' },
      ],
    });
  });

  it('falls back to the newest take that is not rejected, and to no poster with no take', () => {
    const start = ev(
      'run.start',
      { title: 'Poster', size: 'quick', budget_usd: 0, gates: 'autopilot' },
      { by: 'user', ...at(0) },
    );
    const assets = [
      record('as_source', { path: 'sources/talk.mp4' }),
      record('as_still', { path: 'assets/image/still.png', type: 'image' }),
      record('as_cut', { path: 'assets/video/cut.mp4' }),
      record('as_bad', { path: 'assets/video/bad.mp4' }),
      record('as_audio', { path: 'assets/audio/voice.wav', type: 'audio' }),
    ];
    const events: KnownEvent[] = [
      start,
      ev('asset.add', { asset: 'as_source' }, { by: 'studio', ...at(1) }),
      ev('asset.add', { asset: 'as_still', slot: 'thumb' }, { by: 'studio', ...at(2) }),
      ev('asset.add', { asset: 'as_cut', slot: 'clip-1' }, { by: 'studio', ...at(3) }),
      ev('asset.add', { asset: 'as_bad', slot: 'clip-1' }, { by: 'studio', ...at(4) }),
      ev('asset.status', { asset: 'as_bad', status: 'rejected' }, at(5)),
      ev('asset.add', { asset: 'as_audio', slot: 'voice' }, { by: 'studio', ...at(6) }),
    ];
    const posterOf = (list: KnownEvent[]) =>
      libraryRuns(list, assets, { key: 'k1', name: 'promo' })[0]?.poster;

    expect(posterOf(events)).toEqual({
      id: 'as_cut',
      path: 'assets/video/cut.mp4',
      type: 'video',
      role: 'take',
      label: 'clip-1',
      rights: assets[2]?.rights,
    });
    // A source added with no slot is not a take, so it is never the poster.
    expect(posterOf(events.slice(0, 2))).toBeNull();
  });

  it('keeps the runs that match every filter field', () => {
    const { events, assets } = endedRun();
    const runs = libraryRuns(events, assets, { key: 'k1', name: 'talks' });
    const count = (filter: Parameters<typeof filterLibrary>[1]) =>
      filterLibrary(runs, filter).length;

    expect([
      count({ text: 'TALK clip-1' }),
      count({ text: 'launch' }),
      count({ workflow: 'clips' }),
      count({ state: 'active' }),
      count({ since: '2026-12-01', until: '2026-12-01' }),
      count({ since: '2026-12-02' }),
      count({ ai_made: false }),
    ]).toEqual([1, 0, 1, 0, 1, 0, 0]);
  });
});
