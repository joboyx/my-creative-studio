import { describe, expect, it } from 'vitest';
import { type CheckVerdict, fold } from '../../../src/core/index.js';
import { checkDelivery, deliveryBlockers, gateOptions } from '../../../src/core/rules/index.js';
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

describe('gateOptions', () => {
  it('adds accept-not-run to the final gate while a check that did not run blocks', () => {
    const state = fold([check('ck_loud', 'not_run')]);

    expect(gateOptions(state, 'final', ['approve', 'notes'])).toEqual([
      'approve',
      'notes',
      'accept-not-run',
    ]);
    expect(gateOptions(state, 'final', ['accept-not-run'])).toEqual(['accept-not-run']);
    expect(gateOptions(state, 'version', ['approve'])).toEqual(['approve']);
  });

  it('keeps approve when the final gate is opened with no options and a check did not run', () => {
    const state = fold([check('ck_loud', 'not_run')]);

    expect(gateOptions(state, 'final', [])).toEqual(['approve', 'accept-not-run']);
  });

  it('keeps the final gate options when only failed checks block', () => {
    const state = fold([check('ck_peak', 'fail'), check('ck_loud', 'not_run'), acceptNotRun]);

    expect(gateOptions(state, 'final', ['approve'])).toEqual(['approve']);
  });
});

describe('checkDelivery', () => {
  const userStart = (gates: 'checkpoints' | 'autopilot') =>
    ev('run.start', { title: 'T', size: 'standard', budget_usd: 20, gates }, { by: 'user' });

  it('lets the run end when no check blocks', () => {
    expect(checkDelivery(fold([userStart('checkpoints'), check('ck_size', 'pass')]))).toEqual({
      ok: true,
    });
  });

  it('refuses with delivery_blocked, names the checks and the steps that unblock them', () => {
    const decision = checkDelivery(
      fold([userStart('checkpoints'), check('ck_loud', 'not_run'), check('ck_peak', 'fail')]),
    );

    expect(decision).toEqual({
      ok: false,
      code: 'delivery_blocked',
      message:
        'Checks block delivery, so the run cannot end: ck_loud (not_run), ck_peak (fail). To unblock: fix what the failed checks found and run them again; to deliver without the checks that did not run, open the final gate (mycs gate open final --title <question>) and the user answers accept-not-run (mycs gate resolve final accept-not-run --by user). To quit without delivery, use mycs stop.',
    });
  });

  it('says to set an auto final gate to ask before the user can accept', () => {
    const decision = checkDelivery(fold([userStart('autopilot'), check('ck_loud', 'not_run')]));

    expect(decision).toMatchObject({
      message: expect.stringContaining(
        'the final gate is auto, so the user sets it to ask first (mycs gates set --gate final --mode ask --by user)',
      ),
    });
  });
});
