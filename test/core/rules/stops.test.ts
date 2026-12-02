import { describe, expect, it } from 'vitest';
import { type CheckVerdict, fold } from '../../../src/core/index.js';
import { productionStop, reviewRounds } from '../../../src/core/rules/index.js';
import { PROMISE, approvedRun, ev } from '../builders.js';

function take(asset: string, slot: string, verdict: CheckVerdict) {
  return [
    ev('asset.add', { asset, slot }, { by: 'studio' }),
    ev(
      'check',
      { id: `ck_${asset}`, asset, kind: 'measured', name: 'duration', verdict },
      { by: 'studio' },
    ),
  ];
}

describe('productionStop', () => {
  it('lets production go on in a run within its budget', () => {
    expect(productionStop(fold(approvedRun()))).toBeNull();
  });

  it('stops when settled plus reserved spend is over the budget', () => {
    const state = fold([
      ...approvedRun({ budgetUsd: 10 }),
      ev('spend.reserve', { call: 'c1', provider: 'example', usd: 6 }),
      ev('spend.settle', { call: 'c1', usd: 8 }),
      ev('spend.reserve', { call: 'c2', provider: 'example', usd: 2.5 }),
    ]);

    expect(productionStop(state)).toEqual({
      code: 'over_budget',
      message: 'Spend is $10.50, over the $10.00 budget.',
    });
  });

  it('stops when the latest two takes of one slot each fail a check', () => {
    const notInARow = [
      ...approvedRun(),
      ...take('as_1', 'shot1', 'fail'),
      ...take('as_2', 'shot1', 'pass'),
      ...take('as_3', 'shot2', 'fail'),
      ...take('as_4', 'shot1', 'fail'),
    ];
    const twoInARow = [...notInARow, ...take('as_5', 'shot1', 'fail')];

    expect(productionStop(fold(notInARow))).toBeNull();
    expect(productionStop(fold(twoInARow))).toEqual({
      code: 'takes_failed',
      message: 'The last 2 takes for shot1 failed their checks (as_4, as_5).',
    });
  });

  it('clears the failed-takes stop on a newer take with no failed check', () => {
    const stopped = [
      ...approvedRun(),
      ...take('as_1', 'shot1', 'fail'),
      ...take('as_2', 'shot1', 'fail'),
    ];

    expect(productionStop(fold(stopped))?.code).toBe('takes_failed');
    expect(productionStop(fold([...stopped, ...take('as_3', 'shot1', 'pass')]))).toBeNull();
  });

  it('clears the failed-takes stop when the user picks a take of the slot', () => {
    const picked = [
      ...approvedRun(),
      ...take('as_1', 'shot1', 'fail'),
      ...take('as_2', 'shot1', 'fail'),
      ev('asset.status', { asset: 'as_1', status: 'picked' }, { by: 'user' }),
    ];

    expect(productionStop(fold(picked))).toBeNull();
  });

  it('uses the latest verdict of each check', () => {
    const state = fold([
      ...approvedRun(),
      ...take('as_1', 'shot1', 'fail'),
      ...take('as_2', 'shot1', 'fail'),
      ev('check', {
        id: 'ck_as_1',
        asset: 'as_1',
        kind: 'measured',
        name: 'duration',
        verdict: 'pass',
      }),
    ]);

    expect(productionStop(state)).toBeNull();
  });

  it('stops on a promise swap until a fresh concept-and-budget approval', () => {
    const swapped = [...approvedRun(), ev('promise.lock', { ...PROMISE, motion: 'animation' })];
    const notApproved = [
      ...swapped,
      ev('gate.resolve', { gate: 'concept-and-budget', answer: 'notes' }, { by: 'user' }),
    ];
    const approved = [
      ...notApproved,
      ev('gate.resolve', { gate: 'concept-and-budget', answer: 'approve' }, { by: 'user' }),
    ];

    expect(productionStop(fold(swapped))).toEqual({
      code: 'promise_swapped',
      message: 'The promise changed; approve the concept and budget again to go on.',
    });
    expect(productionStop(fold(notApproved))?.code).toBe('promise_swapped');
    expect(productionStop(fold(approved))).toBeNull();
  });
});

describe('reviewRounds', () => {
  function versions(n: number) {
    return Array.from({ length: n }, (_, i) =>
      ev('version.add', { deliverable: 'main', version: i + 1, asset: `as_v${i + 1}` }),
    );
  }

  it('counts the versions of a deliverable and is over the soft limit from the fourth', () => {
    const other = ev('version.add', { deliverable: 'square', version: 1, asset: 'as_sq' });

    expect(reviewRounds(fold([other]), 'main')).toEqual({ rounds: 0, overSoftLimit: false });
    expect(reviewRounds(fold([...versions(3), other]), 'main')).toEqual({
      rounds: 3,
      overSoftLimit: false,
    });
    expect(reviewRounds(fold(versions(4)), 'main')).toEqual({ rounds: 4, overSoftLimit: true });
  });
});
