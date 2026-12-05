import { describe, expect, it } from 'vitest';
import {
  type KnownEvent,
  checkDiff,
  checkEventHold,
  checkAuthority,
  fold,
  isNoteOpen,
  notePinProblem,
  promiseItems,
  sortedNotes,
  versionOf,
} from '../../src/core/index.js';
import { ev } from './builders.js';

/*
 * The review room rules: notes folded per round, the plan the storyboard gate locks, the check
 * diff between versions, and the promise against what was delivered.
 */

const start = ev(
  'run.start',
  { title: 'Talk clips', size: 'standard', budget_usd: 0, gates: 'checkpoints' },
  { by: 'user' },
);

function check(
  id: string,
  asset: string,
  name: string,
  verdict: 'pass' | 'fail' | 'not_run',
  value?: number,
) {
  return ev(
    'check',
    {
      id,
      asset,
      kind: name === 'reviewer' ? 'reviewed' : 'measured',
      name,
      verdict,
      ...(value === undefined ? {} : { value }),
    },
    { by: 'studio' },
  );
}

/**
 * A run with clip-1 v1 (as_v1) at the final gate: the user pins two notes and answers notes, the
 * agent makes v2 (as_v2) and answers both notes.
 */
function twoRounds(): KnownEvent[] {
  return [
    start,
    ev('version.add', { deliverable: 'clip-1', version: 1, asset: 'as_v1' }),
    ev('gate.open', { gate: 'final', title: 'Ship clip-1?', options: ['approve', 'notes'] }),
    ev(
      'note.add',
      { note: 'nt_late', asset: 'as_v1', at_s: 4.5, end_s: 6, text: 'The hook comes late' },
      { by: 'user' },
    ),
    ev(
      'note.add',
      {
        note: 'nt_face',
        asset: 'as_v1',
        at_s: 1.2,
        region: { x: 0.1, y: 0.6, w: 0.8, h: 0.3 },
        text: 'The caption covers the face',
      },
      { by: 'user' },
    ),
    ev('gate.resolve', { gate: 'final', answer: 'notes' }, { by: 'user' }),
    ev('version.add', { deliverable: 'clip-1', version: 2, asset: 'as_v2' }),
    ev('note.answer', { note: 'nt_face', text: 'Captions moved up', addressed_in: 2 }),
  ];
}

describe('review notes in the projection', () => {
  it('pins each note to its asset, time range and region in the round it was added', () => {
    const state = fold(twoRounds());

    expect(state.notes['nt_late']).toEqual({
      note: 'nt_late',
      asset: 'as_v1',
      atS: 4.5,
      endS: 6,
      text: 'The hook comes late',
      by: 'user',
      at: expect.any(String),
      round: 1,
      answers: [],
    });
    expect(state.notes['nt_face']).toMatchObject({
      region: { x: 0.1, y: 0.6, w: 0.8, h: 0.3 },
      round: 1,
      addressedIn: 2,
      answers: [{ text: 'Captions moved up', by: 'agent', addressedIn: 2 }],
    });
  });

  it('closes a round with a notes answer at the final gate, so a later note is in round 2', () => {
    const state = fold([
      ...twoRounds(),
      ev(
        'note.add',
        { note: 'nt_end', asset: 'as_v2', at_s: 9, text: 'Cut before the applause' },
        {
          by: 'user',
        },
      ),
    ]);

    expect(state.reviewRound).toBe(2);
    expect(state.notes['nt_end']?.round).toBe(2);
  });

  it('does not count a notes answer at another gate as a review round', () => {
    const state = fold([
      start,
      ev('gate.open', { gate: 'version', title: 'Versions ready', options: ['approve'] }),
      ev('gate.resolve', { gate: 'version', answer: 'notes' }, { by: 'user' }),
    ]);

    expect(state.reviewRound).toBe(1);
  });

  it('ignores a note the agent wrote for the user', () => {
    const state = fold([
      start,
      ev('note.add', { note: 'nt_x', asset: 'as_v1', text: 'Looks great' }, { by: 'agent' }),
    ]);

    expect(state.notes).toEqual({});
  });

  it('lists notes by round, then by time, and tells open notes from answered ones', () => {
    const state = fold(twoRounds());

    expect(sortedNotes(state).map((note) => [note.note, isNoteOpen(note)])).toEqual([
      ['nt_face', false],
      ['nt_late', true],
    ]);
  });

  it('shows an answer that names a version in the feed', () => {
    const state = fold(twoRounds());

    expect(state.feed.at(-1)?.text).toBe('Answer to nt_face (addressed in v2): Captions moved up');
  });

  it('names versions and notes for a reader, and keeps the ids in the text for the agent', () => {
    const state = fold(twoRounds());
    const named = (kind: string) =>
      state.feed.filter((item) => item.kind === kind).map((item) => item.named);

    expect(named('version.add')).toEqual(['clip-1 v1 added', 'clip-1 v2 added']);
    expect(named('note.add')).toEqual([
      'Note on clip-1 v1: The hook comes late',
      'Note on clip-1 v1: The caption covers the face',
    ]);
    expect(named('note.answer')).toEqual([
      'Answer to “The caption covers the face” (addressed in v2): Captions moved up',
    ]);
    // A line that names no id has no reader text of its own.
    expect(named('gate.open')).toEqual([undefined]);
  });

  it('names a take by its slot and its number there', () => {
    const state = fold([
      start,
      ev('asset.add', { asset: 'as_src' }, { by: 'studio' }),
      ev('asset.add', { asset: 'as_t1', slot: 'clip-1' }, { by: 'studio' }),
      ev('asset.add', { asset: 'as_t2', slot: 'clip-1' }, { by: 'studio' }),
      ev('asset.status', { asset: 'as_t2', status: 'picked' }),
    ]);

    expect(state.feed.slice(1).map((item) => item.named)).toEqual([
      'Added a file to the run',
      'clip-1 take 1 added',
      'clip-1 take 2 added',
      'clip-1 take 2 picked',
    ]);
    expect(state.feed.at(-1)?.text).toBe('Asset as_t2 picked');
  });

  it('says each check verdict in words, on the take it checks', () => {
    const check = (id: string, verdict: 'pass' | 'fail' | 'not_run', more = {}) =>
      ev('check', { id, asset: 'as_t1', kind: 'measured', name: 'captions', verdict, ...more });
    const state = fold([
      start,
      ev('asset.add', { asset: 'as_t1', slot: 'clip-1' }, { by: 'studio' }),
      check('ck_a', 'pass', { metric: 'lines', value: 2, threshold: 3 }),
      check('ck_b', 'fail'),
      check('ck_c', 'not_run'),
    ]);

    expect(state.feed.filter((item) => item.kind === 'check').map((item) => item.named)).toEqual([
      'Check captions passed on clip-1 take 1 (lines 2, threshold 3)',
      'Check captions failed on clip-1 take 1',
      'Check captions did not run on clip-1 take 1',
    ]);
    // The agent's text keeps the verdict word the CLI uses.
    expect(state.feed.at(-1)?.text).toBe('Check captions: not_run');
  });
});

describe('who may write notes, and when', () => {
  it('refuses an agent note with needs_user and a message that names the relay step', () => {
    const decision = checkAuthority(fold([start]), {
      run: 'r1',
      by: 'agent',
      type: 'note.add',
      data: { note: 'nt_x', text: 'Looks great' },
    });

    expect(decision).toMatchObject({ ok: false, code: 'needs_user' });
    expect(decision.ok ? '' : decision.message).toContain('--by user');
  });

  it('lets the user pin a note and the agent answer it while the final gate waits', () => {
    const waiting = fold(twoRounds().slice(0, 3));

    expect(
      checkEventHold(waiting, {
        run: 'r1',
        by: 'user',
        type: 'note.add',
        data: { note: 'nt_y', text: 'Too loud' },
      }),
    ).toEqual({ ok: true });
    expect(
      checkEventHold(waiting, {
        run: 'r1',
        by: 'agent',
        type: 'note.answer',
        data: { note: 'nt_y', text: 'Lowered it by 3 dB' },
      }),
    ).toEqual({ ok: true });
  });
});

describe('notePinProblem', () => {
  it.each([
    [{ at_s: 2 }, null],
    [{ at_s: 2, end_s: 4 }, null],
    [{ region: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 } }, null],
    [{ end_s: 4 }, 'a time range needs a start time too'],
    [{ at_s: 4, end_s: 4 }, 'the end of a time range must come after its start'],
    [
      { region: { x: 0.6, y: 0, w: 0.5, h: 0.2 } },
      'a region must lie inside the frame (x + w and y + h at most 1)',
    ],
    [{ region: { x: 0, y: 0, w: 0, h: 0.2 } }, 'a region needs a width and a height above 0'],
  ])('%j gives %j', (pin, problem) => {
    expect(notePinProblem(pin)).toBe(problem);
  });
});

describe('versionOf', () => {
  it('names the deliverable and version of an asset, and null for a take', () => {
    const state = fold(twoRounds());

    expect(versionOf(state, 'as_v2')).toEqual({ deliverable: 'clip-1', version: 2 });
    expect(versionOf(state, 'as_take')).toBeNull();
  });
});

describe('checkDiff', () => {
  const versions = [
    start,
    ev('version.add', { deliverable: 'clip-1', version: 1, asset: 'as_v1' }),
    ev('version.add', { deliverable: 'clip-1', version: 2, asset: 'as_v2' }),
  ];

  it('sorts each check of v2 against v1 into fixed, broke, still failing, still not run, new, not rechecked and still passing', () => {
    const state = fold([
      ...versions,
      check('ck_0', 'as_v1', 'loudness', 'not_run'),
      check('ck_00', 'as_v2', 'loudness', 'fail'),
      check('ck_1', 'as_v1', 'captions', 'fail'),
      check('ck_2', 'as_v1', 'audio', 'pass'),
      check('ck_3', 'as_v1', 'reviewer', 'not_run'),
      check('ck_4', 'as_v1', 'duration', 'pass', 6),
      check('ck_5', 'as_v1', 'no_bars', 'pass'),
      check('ck_6', 'as_v2', 'captions', 'pass'),
      check('ck_7', 'as_v2', 'audio', 'fail'),
      check('ck_8', 'as_v2', 'reviewer', 'not_run'),
      check('ck_9', 'as_v2', 'duration', 'pass', 5.5),
      check('ck_10', 'as_v2', 'safe_zone', 'pass'),
    ]);

    const diff = checkDiff(state, 'clip-1');

    expect(diff?.from.version).toBe(1);
    expect(diff?.to.version).toBe(2);
    expect(diff?.rows.map((row) => [row.name, row.change])).toEqual([
      ['audio', 'broke'],
      ['loudness', 'still_failing'],
      ['reviewer', 'still_not_run'],
      ['captions', 'fixed'],
      ['safe_zone', 'new'],
      ['no_bars', 'not_rechecked'],
      ['duration', 'still_passing'],
    ]);
    expect(diff?.rows.find((row) => row.name === 'duration')).toMatchObject({
      before: { value: 6 },
      after: { value: 5.5 },
    });
  });

  it('compares a named version with the one before it, and is null for a first version', () => {
    const state = fold([
      ...versions,
      ev('version.add', { deliverable: 'clip-1', version: 3, asset: 'as_v3' }),
    ]);

    expect(checkDiff(state, 'clip-1', 2)).toMatchObject({
      from: { version: 1 },
      to: { version: 2 },
    });
    expect(checkDiff(state, 'clip-1', 1)).toBeNull();
    expect(checkDiff(state, 'clip-9')).toBeNull();
  });
});

describe('promise against delivered', () => {
  const plan = {
    rows: [
      {
        id: 'clip-1',
        title: 'Why the bridge fell',
        in_s: 10,
        out_s: 40,
        hook: 'A claim',
        why: 'Standalone',
      },
      { id: 'clip-2', title: 'The fix', in_s: 50, out_s: 72.5, hook: 'A question', why: 'Payoff' },
    ],
  };
  const approved = [
    start,
    ev('doc.put', {
      block: 'brief',
      id: 'brief',
      body: { goal: 'Two clips', platforms: ['reels', 'shorts'] },
    }),
    ev('doc.put', { block: 'storyboard', id: 'plan', body: plan }),
    ev('gate.open', { gate: 'storyboard', title: 'Cut these 2 clips?', options: ['approve'] }),
    ev('gate.resolve', { gate: 'storyboard', answer: 'approve' }, { by: 'user' }),
  ];

  it('locks the plan rows and the brief platforms when the storyboard gate passes', () => {
    const state = fold(approved);

    expect(state.plan).toMatchObject({
      rows: [
        { id: 'clip-1', title: 'Why the bridge fell', lengthS: 30 },
        { id: 'clip-2', title: 'The fix', lengthS: 22.5 },
      ],
      platforms: ['reels', 'shorts'],
    });
  });

  it('keeps the approved plan when the agent changes the plan afterwards', () => {
    const state = fold([
      ...approved,
      ev('doc.put', { block: 'storyboard', id: 'plan', body: { rows: [plan.rows[0]] } }),
    ]);

    expect(state.plan?.rows.map((row) => row.id)).toEqual(['clip-1', 'clip-2']);
  });

  it('has no promise before the plan passes its gate, nor after a notes answer', () => {
    const notes = fold([
      ...approved.slice(0, 4),
      ev('gate.resolve', { gate: 'storyboard', answer: 'notes' }, { by: 'user' }),
    ]);

    expect(promiseItems(fold(approved.slice(0, 4)))).toBeNull();
    expect(promiseItems(notes)).toBeNull();
  });

  it('holds each row and platform against its delivered file, or missing', () => {
    const state = fold([
      ...approved,
      ev('version.add', { deliverable: 'clip-1', version: 1, asset: 'as_v1' }),
      check('ck_1', 'as_v1', 'duration', 'pass', 30.1),
      ev('asset.add', { asset: 'as_d1', deliver: { platform: 'reels', deliverable: 'clip-1' } }),
      check('ck_2', 'as_d1', 'duration', 'pass', 30.2),
    ]);

    expect(
      promiseItems(state)?.map((item) => ({
        what: `${item.deliverable} ${item.platform}`,
        version: item.version,
        delivered: item.delivery?.asset ?? null,
        promisedS: item.promisedS,
        deliveredS: item.deliveredS,
      })),
    ).toEqual([
      { what: 'clip-1 reels', version: 1, delivered: 'as_d1', promisedS: 30, deliveredS: 30.2 },
      { what: 'clip-1 shorts', version: 1, delivered: null, promisedS: 30, deliveredS: null },
      { what: 'clip-2 reels', version: null, delivered: null, promisedS: 22.5, deliveredS: null },
      { what: 'clip-2 shorts', version: null, delivered: null, promisedS: 22.5, deliveredS: null },
    ]);
  });

  it('holds each row against any platform when the brief names no platforms', () => {
    const state = fold([
      start,
      ev('doc.put', {
        block: 'brief',
        id: 'brief',
        body: { goal: 'Two clips', platform: 'Reels' },
      }),
      ...approved.slice(2),
      ev('asset.add', { asset: 'as_d2', deliver: { platform: 'tiktok', deliverable: 'clip-2' } }),
    ]);

    expect(
      promiseItems(state)?.map((item) => [
        item.deliverable,
        item.platform,
        item.delivery?.asset ?? null,
      ]),
    ).toEqual([
      ['clip-1', null, null],
      ['clip-2', null, 'as_d2'],
    ]);
  });
});

describe('promise of a storyboard whose rows are shots', () => {
  const beats = [
    { id: 'hook', title: 'Hook', in_s: 0, out_s: 5, hook: 'A claim', why: 'Opens' },
    { id: 'demo', title: 'The demo', in_s: 5, out_s: 40, hook: 'Proof', why: 'Shows it' },
    { id: 'end-card', title: 'End card', in_s: 40, out_s: 45, hook: 'Name', why: 'Closes' },
  ];
  const deliverables = [
    { id: 'reel', title: 'Full reel', length_s: 45 },
    { id: 'hero-loop', title: 'Hero loop', length_s: 12 },
  ];
  const approve = (body: unknown) => [
    start,
    ev('doc.put', { block: 'brief', id: 'brief', body: { goal: 'A demo reel' } }),
    ev('doc.put', { block: 'storyboard', id: 'plan', body }),
    ev('gate.open', { gate: 'storyboard', title: 'Make the reel?', options: ['approve'] }),
    ev('gate.resolve', { gate: 'storyboard', answer: 'approve' }, { by: 'user' }),
  ];
  const deliver = (asset: string, deliverable: string, supersedes?: string) =>
    ev('asset.add', {
      asset,
      deliver: { platform: 'master', deliverable },
      ...(supersedes === undefined
        ? {}
        : {
            supersedes: {
              asset: supersedes,
              path: `deliver/superseded/${deliverable}.${supersedes}.mp4`,
            },
          }),
    });
  const delivered = [
    deliver('as_reel1', 'reel'),
    deliver('as_loop1', 'hero-loop'),
    // A later version of the reel, passed at the final gate, replaces the first file.
    deliver('as_reel2', 'reel', 'as_reel1'),
    ev('asset.add', { asset: 'as_rights', deliver: { platform: 'rights', deliverable: 'log' } }),
  ];
  const held = (state: ReturnType<typeof fold>) =>
    promiseItems(state)?.map((item) => [
      item.deliverable,
      item.title,
      item.promisedS,
      item.delivery?.asset ?? null,
    ]);

  it('holds the deliverables the storyboard names, not its rows, against the current files', () => {
    const state = fold([...approve({ rows: beats, deliverables }), ...delivered]);

    expect(held(state)).toEqual([
      ['reel', 'Full reel', 45, 'as_reel2'],
      ['hero-loop', 'Hero loop', 12, 'as_loop1'],
    ]);
  });

  it('names a deliverable missing until it is delivered', () => {
    const state = fold([...approve({ rows: beats, deliverables }), deliver('as_reel1', 'reel')]);

    expect(held(state)).toEqual([
      ['reel', 'Full reel', 45, 'as_reel1'],
      ['hero-loop', 'Hero loop', 12, null],
    ]);
  });

  it('reads a legacy plan of shots with no named deliverables as the works the run delivered', () => {
    const state = fold([...approve({ rows: beats }), ...delivered]);

    // The current files in delivery order; the rights log is no work of its own.
    expect(held(state)).toEqual([
      ['hero-loop', 'hero-loop', null, 'as_loop1'],
      ['reel', 'reel', null, 'as_reel2'],
    ]);
  });

  it('keeps each row a deliverable while the plan names none and nothing is delivered', () => {
    const state = fold(approve({ rows: beats }));

    expect(held(state)).toEqual([
      ['hook', 'Hook', 5, null],
      ['demo', 'The demo', 35, null],
      ['end-card', 'End card', 5, null],
    ]);
  });
});
