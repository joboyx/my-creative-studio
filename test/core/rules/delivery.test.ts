import { describe, expect, it } from 'vitest';
import { type CheckVerdict, fold } from '../../../src/core/index.js';
import { deliveryBlockers } from '../../../src/core/rules/index.js';
import { ev } from '../builders.js';

function check(id: string, verdict: CheckVerdict) {
  return ev('check', { id, kind: 'measured', name: id, verdict }, { by: 'studio' });
}

const acceptNotRun = ev(
  'gate.resolve',
  { gate: 'final', answer: 'accept-not-run' },
  { by: 'user' },
);

function blockerIds(events: Parameters<typeof fold>[0]) {
  return deliveryBlockers(fold(events)).map((blocker) => blocker.id);
}

describe('deliveryBlockers', () => {
  it('blocks on checks that failed or did not run, and not on passes', () => {
    expect(
      blockerIds([check('ck_size', 'pass'), check('ck_loud', 'not_run'), check('ck_peak', 'fail')]),
    ).toEqual(['ck_loud', 'ck_peak']);
  });

  it('stops blocking on a not-run check once the user accepts it at the final gate', () => {
    const events = [check('ck_loud', 'not_run'), check('ck_peak', 'fail')];

    expect(blockerIds([...events, acceptNotRun])).toEqual(['ck_peak']);
  });

  it('ignores other answers and other gates', () => {
    const events = [
      check('ck_loud', 'not_run'),
      ev('gate.resolve', { gate: 'final', answer: 'approve' }, { by: 'user' }),
      ev('gate.resolve', { gate: 'version', answer: 'accept-not-run' }, { by: 'user' }),
    ];

    expect(blockerIds(events)).toEqual(['ck_loud']);
  });

  it('blocks again on a not-run result recorded after the acceptance', () => {
    const events = [check('ck_loud', 'not_run'), acceptNotRun, check('ck_loud', 'not_run')];

    expect(blockerIds(events)).toEqual(['ck_loud']);
  });

  it('uses the latest verdict of a check', () => {
    expect(blockerIds([check('ck_loud', 'not_run'), check('ck_loud', 'pass')])).toEqual([]);
  });
});
