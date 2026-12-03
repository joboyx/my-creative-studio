import { spawnSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type EventInput,
  type KnownEvent,
  type WriterContext,
  appendEvent,
  fold,
  loadSettings,
  processOwner,
  readEvents,
  releaseCall,
  reserveCall,
  settleCall,
  settleDangling,
} from '../../src/core/index.js';
import { PROMISE } from './builders.js';
import { SLOW } from '../slow.js';
import { makeTempDir, removeTempDir } from '../temp-dir.js';

let context: WriterContext;

beforeEach(() => {
  const projectDir = makeTempDir('mycs-spend-');
  const home = makeTempDir('mycs-spend-home-');
  context = { projectDir, home, settings: loadSettings({ projectDir, home }).settings };
});

afterEach(() => {
  removeTempDir(context.projectDir);
  removeTempDir(context.home);
});

function given(...inputs: EventInput[]): void {
  for (const input of inputs) appendEvent(context.projectDir, input);
}

// A run the user approved for money: $5 budget, concept gate passed, promise locked.
function approved(budget = 5): void {
  given(
    {
      run: 'r1',
      by: 'user',
      type: 'run.start',
      data: { title: 'Launch cut', size: 'standard', budget_usd: budget, gates: 'checkpoints' },
    },
    { run: 'r1', by: 'agent', type: 'stage.enter', data: { stage: 'W1' } },
    {
      run: 'r1',
      by: 'user',
      type: 'gate.resolve',
      data: { gate: 'concept-and-budget', answer: 'approve' },
    },
    { run: 'r1', by: 'agent', type: 'promise.lock', data: PROMISE },
  );
}

const state = () => fold(readEvents(context.projectDir), 'r1');
const types = () => readEvents(context.projectDir).map((event) => event.type);

describe('reserve, settle and release', () => {
  it('reserves the worst case, then settles the real cost: spend shows settled, nothing held', () => {
    approved();

    const reserved = reserveCall(context, {
      run: 'r1',
      provider: 'example',
      model: 'video-1',
      usd: 0.55,
      owned: true,
    });
    if ('refused' in reserved) throw new Error(reserved.message);
    expect(state().spend).toMatchObject({ settledUsd: 0, reservedUsd: 0.55 });
    expect(reserved.data.owner).toEqual(processOwner());

    settleCall(context, 'r1', { call: reserved.data.call, usd: 0.46, basis: 'cost_model' });

    expect(state().spend).toMatchObject({ settledUsd: 0.46, reservedUsd: 0 });
    expect(state().spend.byCall[reserved.data.call]).toMatchObject({
      reservedUsd: 0.55,
      settledUsd: 0.46,
      state: 'settled',
      basis: 'cost_model',
    });
  });

  it('releases a call that failed: nothing settled, nothing held', () => {
    approved();
    const reserved = reserveCall(context, { run: 'r1', provider: 'example', usd: 1 });
    if ('refused' in reserved) throw new Error(reserved.message);

    releaseCall(context, 'r1', reserved.data.call, 'example answered 500');

    expect(state().spend).toMatchObject({ settledUsd: 0, reservedUsd: 0 });
    expect(state().feed.at(-1)?.text).toBe('Released reservation: example answered 500');
  });

  it('refuses a reservation over the budget and writes nothing', () => {
    approved(1);

    const result = reserveCall(context, { run: 'r1', provider: 'example', usd: 1.01 });

    expect(result).toMatchObject({ refused: true, code: 'over_budget' });
    expect(types()).not.toContain('spend.reserve');
  });

  it('refuses a reservation over the provider cap of the home settings', () => {
    approved(10);
    context.settings = { ...context.settings, spend_caps: { example: 0.5 } };

    expect(reserveCall(context, { run: 'r1', provider: 'example', usd: 0.6 })).toEqual({
      refused: true,
      code: 'over_provider_cap',
      message:
        '$0.60 for example would bring it to $0.60 in this run, over its $0.50 cap per run ($0.00 already spent or reserved in this run); ask the user to raise spend_caps.example in the home settings.json.',
    });
  });

  it('pauses the run as the studio when a settlement goes over the budget', () => {
    approved(1);
    const reserved = reserveCall(context, { run: 'r1', provider: 'example', usd: 0.9 });
    if ('refused' in reserved) throw new Error(reserved.message);

    const { paused } = settleCall(context, 'r1', { call: reserved.data.call, usd: 1.2 });

    expect(paused).toEqual({
      code: 'over_budget',
      message: 'Spend is $1.20, over the $1.00 budget.',
    });
    expect(state()).toMatchObject({ paused: true, pausedBy: 'studio' });
  });
});

describe('settleDangling', SLOW, () => {
  // The pid of a process that has ended.
  function deadPid(): number {
    const child = spawnSync(process.execPath, ['-e', '0']);
    return child.pid ?? 0;
  }

  function reserve(call: string, owner?: { pid: number; host: string }): void {
    given({
      run: 'r1',
      by: 'studio',
      type: 'spend.reserve',
      data: { call, provider: 'example', usd: 0.5, ...(owner === undefined ? {} : { owner }) },
    });
  }

  it('settles at the reserved worst case a call whose process on this machine ended', () => {
    approved();
    reserve('sp_dead', { pid: deadPid(), host: processOwner().host });

    expect(settleDangling(context)).toEqual(['sp_dead']);

    expect(state().spend).toMatchObject({ settledUsd: 0.5, reservedUsd: 0 });
    const settle = readEvents(context.projectDir).at(-1) as KnownEvent;
    expect(settle).toMatchObject({
      by: 'studio',
      type: 'spend.settle',
      data: { call: 'sp_dead', usd: 0.5, basis: 'reserved' },
    });
  });

  it('keeps a call whose process runs, one from another machine, and one made by hand', () => {
    approved();
    reserve('sp_live', processOwner());
    reserve('sp_other', { pid: deadPid(), host: 'another-host' });
    reserve('sp_hand');

    expect(settleDangling(context)).toEqual([]);
    expect(state().spend.reservedUsd).toBe(1.5);
  });

  it('runs before every reservation, so a dead call does not hold the budget', () => {
    approved(1);
    reserve('sp_dead', { pid: deadPid(), host: processOwner().host });

    const result = reserveCall(context, { run: 'r1', provider: 'example', usd: 0.4 });

    expect(result).toMatchObject({ type: 'spend.reserve' });
    expect(state().spend).toMatchObject({ settledUsd: 0.5, reservedUsd: 0.4 });
  });
});
