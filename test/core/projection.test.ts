import { describe, expect, it } from 'vitest';
import { checkPaidCall, fold, stateAt } from '../../src/core/index.js';
import { PROMISE, ev, sampleRun, unknownEv } from './builders.js';

describe('fold over the sample run', () => {
  const state = fold(sampleRun());

  it('ends in production with the pilot-take gate open', () => {
    expect(state).toMatchObject({
      run: 'r1',
      title: 'Launch cut',
      size: 'standard',
      budgetUsd: 20,
      workflow: 'clips',
      stage: 'W3',
      stages: ['W0', 'W1', 'W2', 'W3'],
      paused: false,
      stopped: false,
      ended: false,
    });
    expect(state.openGates).toEqual([
      expect.objectContaining({ gate: 'pilot-take', asset: 'as_pilot' }),
    ]);
  });

  it('shows $4.80 settled and $1.20 reserved', () => {
    expect(state.spend.settledUsd).toBe(4.8);
    expect(state.spend.reservedUsd).toBe(1.2);
    expect(state.spend.byCall).toMatchObject({
      c1: { state: 'settled', settledUsd: 1.2, model: 'frames-1' },
      c2: { state: 'settled', settledUsd: 3.6 },
      c3: { state: 'reserved', reservedUsd: 1.2, settledUsd: null },
    });
  });

  it('records each answered gate with the question and the answer', () => {
    expect(
      state.resolvedGates.map(({ gate, title, answer, by }) => ({ gate, title, answer, by })),
    ).toEqual([
      { gate: 'brief', title: 'Approve the brief?', answer: 'approve', by: 'user' },
      {
        gate: 'concept-and-budget',
        title: 'Pick a concept and approve the budget',
        answer: 'night-drive',
        by: 'user',
      },
      { gate: 'storyboard', title: 'Approve the storyboard', answer: 'approve', by: 'user' },
    ]);
  });

  it('holds the composed blocks, assets and checks', () => {
    expect(Object.keys(state.docs)).toEqual(['brief', 'concepts', 'storyboard']);
    expect(state.assets).toEqual({ as_pilot: 'draft' });
    expect(state.slots).toEqual({ shot2: ['as_pilot'] });
    expect(state.promise).toMatchObject({
      provider: 'example',
      model: 'video-1',
      lengthS: 30,
      format: '9:16',
      motion: 'live action',
    });
    expect(state.promiseSwaps).toBe(0);
    expect(state.checks['ck_19']).toMatchObject({ verdict: 'pass', asset: 'as_pilot' });
    expect(state.checkCounts).toEqual({ pass: 1, fail: 0, not_run: 0 });
    expect(state.lastIndex).toBe(sampleRun().length - 1);
  });

  it('builds a feed of every event except composed blocks', () => {
    expect(state.feed.map((item) => item.kind)).toEqual([
      'run.start',
      'stage.enter',
      'gate.open',
      'gate.resolve',
      'stage.enter',
      'gate.open',
      'gate.resolve',
      'promise.lock',
      'say',
      'stage.enter',
      'spend.reserve',
      'spend.settle',
      'gate.open',
      'gate.resolve',
      'stage.enter',
      'spend.reserve',
      'spend.settle',
      'asset.add',
      'check',
      'gate.open',
      'spend.reserve',
    ]);
    expect(state.feed.filter((item) => item.kind.startsWith('spend.')).map((i) => i.text)).toEqual([
      'Reserved $1.20 for example/frames-1',
      'Spent $1.20',
      'Reserved $3.60 for example',
      'Spent $3.60',
      'Reserved $1.20 for example',
    ]);
    expect(state.feed).toContainEqual(
      expect.objectContaining({
        kind: 'say',
        text: 'Promise locked: 9:16, 30 s',
        why: 'The concept gate passed',
      }),
    );
    expect(state.feed).toContainEqual(
      expect.objectContaining({
        kind: 'gate.resolve',
        by: 'user',
        text: expect.stringMatching(/^brief: approve/),
      }),
    );
  });
});

describe('apply rules', () => {
  it('releases a reservation without a charge', () => {
    const state = fold([
      ev('spend.reserve', { call: 'c1', provider: 'example', usd: 2 }),
      ev('spend.release', { call: 'c1' }),
    ]);

    expect(state.spend).toMatchObject({ settledUsd: 0, reservedUsd: 0 });
    expect(state.spend.byCall['c1']?.state).toBe('released');
    expect(state.feed.at(-1)?.text).toBe('Released reservation');
  });

  it('keeps the latest verdict per check and counts by verdict', () => {
    const check = { kind: 'measured', name: 'loudness' } as const;
    const state = fold([
      ev('check', { ...check, id: 'ck_1', verdict: 'fail' }),
      ev('check', { ...check, id: 'ck_2', verdict: 'not_run' }),
      ev('check', { ...check, id: 'ck_1', verdict: 'pass' }),
    ]);

    expect(state.checks['ck_1']?.verdict).toBe('pass');
    expect(state.checkCounts).toEqual({ pass: 1, fail: 0, not_run: 1 });
  });

  it('tracks picked and rejected assets from status events', () => {
    const state = fold([
      ev('asset.add', { asset: 'as_a' }),
      ev('asset.add', { asset: 'as_b' }),
      ev('asset.add', { asset: 'as_c' }),
      ev('asset.status', { asset: 'as_c', status: 'picked' }, { by: 'user' }),
      ev('asset.status', { asset: 'as_a', status: 'rejected' }, { by: 'user' }),
      ev('asset.status', { asset: 'as_a', status: 'picked' }, { by: 'user' }),
    ]);

    expect(state.assets).toEqual({ as_a: 'picked', as_b: 'draft', as_c: 'picked' });
    expect(state.picked).toEqual(['as_a', 'as_c']);
    expect(state.rejected).toEqual([]);
  });

  it('keeps the latest promise and counts a lock that changes any field as a swap', () => {
    const relock = ev('promise.lock', PROMISE);
    const swap = ev('promise.lock', { ...PROMISE, model: 'video-2' });
    const events = [ev('promise.lock', PROMISE), relock, swap];

    const state = fold(events);

    expect(fold(events.slice(0, 2))).toMatchObject({ promiseSwaps: 0, lastSwapIndex: null });
    expect(state.promise).toMatchObject({ model: 'video-2', index: 2 });
    expect(state).toMatchObject({ promiseSwaps: 1, lastSwapIndex: 2 });
    expect(state.feed.map((item) => item.text)).toEqual([
      'Promise locked: example/video-1, 30 s, 9:16, live action',
      'Promise locked: example/video-1, 30 s, 9:16, live action',
      'Promise changed: example/video-2, 30 s, 9:16, live action',
    ]);
  });

  it('collects the takes of each slot in the order they were added', () => {
    const state = fold([
      ev('asset.add', { asset: 'as_a', slot: 'shot1' }),
      ev('asset.add', { asset: 'as_b', slot: 'shot2' }),
      ev('asset.add', { asset: 'as_c' }),
      ev('asset.add', { asset: 'as_d', slot: 'shot1' }),
    ]);

    expect(state.slots).toEqual({ shot1: ['as_a', 'as_d'], shot2: ['as_b'] });
    expect(Object.keys(state.assets)).toEqual(['as_a', 'as_b', 'as_c', 'as_d']);
    expect(state.feed[0]?.text).toBe('Asset as_a added to shot1');
  });

  it('sets one gate mode, and a preset replaces the single gate modes', () => {
    const start = ev(
      'run.start',
      { title: 'T', size: 'full', budget_usd: 1, gates: 'steer' },
      { by: 'user' },
    );
    const oneGate = ev('gates.set', { gate: 'pilot-take', mode: 'auto' }, { by: 'user' });
    const preset = ev('gates.set', { preset: 'autopilot' }, { by: 'user' });

    expect(fold([start, oneGate]).gates).toEqual({
      preset: 'steer',
      modes: { 'pilot-take': 'auto' },
    });
    expect(fold([start, oneGate, preset]).gates).toEqual({ preset: 'autopilot', modes: {} });
  });

  it('keeps the latest version of each composed block', () => {
    const state = fold([
      ev('doc.put', { block: 'script', id: 'vo', body: 'First draft' }),
      ev('doc.put', { block: 'card', id: 'notes', body: 'Card' }),
      ev('doc.put', { block: 'script', id: 'vo', title: 'Voiceover', body: 'Second draft' }),
    ]);

    expect(state.docs['vo']).toMatchObject({
      block: 'script',
      title: 'Voiceover',
      body: 'Second draft',
    });
    expect(Object.keys(state.docs)).toEqual(['vo', 'notes']);
  });

  it('collects answers under their note and versions per deliverable', () => {
    const state = fold([
      ev(
        'note.add',
        { note: 'nt_1', asset: 'as_v1', at_s: 4.5, text: 'Logo too late' },
        { by: 'user' },
      ),
      ev('note.answer', { note: 'nt_1', text: 'Moved it to 2 s' }),
      ev('version.add', { deliverable: 'main', version: 1, asset: 'as_v1' }),
      ev('version.add', { deliverable: 'main', version: 2, asset: 'as_v2' }),
    ]);

    expect(state.notes['nt_1']).toMatchObject({
      text: 'Logo too late',
      atS: 4.5,
      by: 'user',
      answers: [{ text: 'Moved it to 2 s', by: 'agent' }],
    });
    expect(state.versions['main']?.map(({ version, asset }) => ({ version, asset }))).toEqual([
      { version: 1, asset: 'as_v1' },
      { version: 2, asset: 'as_v2' },
    ]);
  });

  it('sets the pause, stop and end flags and shows warnings in the feed', () => {
    const state = fold([
      ev('warn', { source: 'hook', message: 'post-render hook failed' }, { by: 'studio' }),
      ev('run.pause', { reason: 'after this step' }, { by: 'user' }),
      ev('run.stop', {}, { by: 'user' }),
      ev('run.end', {}),
    ]);

    expect(state).toMatchObject({ paused: true, stopped: true, ended: true });
    expect(state.feed.map((item) => item.text)).toEqual([
      'Warning from hook: post-render hook failed',
      'Paused: after this step',
      'Stopped',
      'Run ended',
    ]);
  });

  it('applies an agent stop from an old log: a stop never reopens the run or its spend', () => {
    // Before the stop needed the user, the agent could stop a run; that stop still holds.
    const state = fold([
      ev(
        'run.start',
        { title: 'T', size: 'standard', budget_usd: 5, gates: 'checkpoints' },
        {
          by: 'user',
        },
      ),
      ev('run.stop', { reason: 'Stuck' }, { by: 'agent' }),
    ]);

    expect(state.stopped).toBe(true);
    expect(state.feed.at(-1)?.text).toBe('Stopped: Stuck');
    expect(checkPaidCall(state, { provider: 'fal', usd: 0.5 })).toMatchObject({
      ok: false,
      code: 'run_stopped',
    });
  });

  it('clears the pause on resume', () => {
    const pause = ev('run.pause', {}, { by: 'user' });
    const resume = ev('run.resume', {}, { by: 'user' });

    expect(fold([pause]).paused).toBe(true);
    expect(fold([pause, resume]).paused).toBe(false);
    expect(fold([pause, resume]).feed.at(-1)).toMatchObject({ by: 'user', text: 'Resumed' });
  });

  it('shows a gate the studio passed in auto mode as auto-approved', () => {
    const state = fold([ev('gate.resolve', { gate: 'brief', answer: 'auto' }, { by: 'studio' })]);

    expect(state.feed).toEqual([
      expect.objectContaining({ kind: 'gate.resolve', by: 'studio', text: 'Auto-approved brief' }),
    ]);
  });

  it('says where a gate answer was given, and keeps it on the answer', () => {
    const open = (gate: string) => ev('gate.open', { gate, title: 'Ship?', options: [] });
    const page = ev(
      'gate.resolve',
      { gate: 'final', answer: 'notes', note: 'Shorter', via: 'page' },
      { by: 'user' },
    );
    const cli = ev(
      'gate.resolve',
      { gate: 'storyboard', answer: 'approve', via: 'cli' },
      { by: 'user' },
    );
    const older = ev('gate.resolve', { gate: 'brief', answer: 'approve' }, { by: 'user' });

    const state = fold([open('final'), page, open('storyboard'), cli, open('brief'), older]);

    expect(
      state.feed.filter((item) => item.kind === 'gate.resolve').map((item) => item.text),
    ).toEqual([
      'final: notes (Ship?): Shorter · answered on the page',
      'storyboard: approve (Ship?) · answered from the CLI',
      'brief: approve (Ship?)',
    ]);
    expect(state.resolvedGates.map((gate) => [gate.by, gate.via])).toEqual([
      ['user', 'page'],
      ['user', 'cli'],
      ['user', undefined],
    ]);
  });

  it('shows shares in the feed', () => {
    const state = fold([ev('share.push', { target: 'dailies' }, { by: 'studio' })]);

    expect(state.feed).toEqual([
      expect.objectContaining({ kind: 'share.push', text: 'Shared to dailies' }),
    ]);
  });

  it('counts unknown events and changes nothing else', () => {
    const known = [ev('stage.enter', { stage: 'W0' })];
    const withUnknown = [...known, unknownEv('shot.plan', { shots: 3 })];

    expect(fold(withUnknown)).toEqual({
      ...fold(known),
      unknownEvents: 1,
      lastIndex: 1,
      lastEventId: withUnknown[1]?.id,
    });
  });
});

describe('runs and the scrubber', () => {
  it('folds only the events of the given run', () => {
    const events = [
      ev('run.start', { title: 'Launch', size: 'quick', budget_usd: 1, gates: 'steer' }),
      ev(
        'run.start',
        { title: 'Variants', size: 'quick', budget_usd: 2, gates: 'autopilot' },
        { run: 'r2' },
      ),
      ev('stage.enter', { stage: 'W3' }, { run: 'r2' }),
    ];

    expect(fold(events, 'r1')).toMatchObject({ run: 'r1', title: 'Launch', stage: null });
    expect(fold(events, 'r2')).toMatchObject({ run: 'r2', title: 'Variants', stage: 'W3' });
  });

  it('shows the run as it was after the first n events', () => {
    const events = sampleRun();
    const n = events.findIndex(
      (event) => event.type === 'stage.enter' && event.data.stage === 'W2',
    );

    const past = stateAt(events, n);

    expect(past.stage).toBe('W1');
    expect(past.spend.settledUsd).toBe(0);
    expect(past.openGates).toEqual([]);
    expect(stateAt(events, 0).lastIndex).toBe(-1);
  });
});
