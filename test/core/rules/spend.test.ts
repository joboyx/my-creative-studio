import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { fold } from '../../../src/core/index.js';
import { checkPaidCall, isGatePassed } from '../../../src/core/rules/index.js';
import { PROMISE, approvedRun, ev } from '../builders.js';

const call = { provider: 'example', usd: 3 };

describe('checkPaidCall', () => {
  it('allows a call within the budget after the concept and budget are approved', () => {
    expect(checkPaidCall(fold(approvedRun()), call)).toEqual({ ok: true });
  });

  it('refuses any paid call before the concept-and-budget gate passes', () => {
    const state = fold([
      ev('run.start', { title: 'T', size: 'standard', budget_usd: 20, gates: 'checkpoints' }),
      ev('gate.resolve', { gate: 'brief', answer: 'approve' }, { by: 'user' }),
      ev('stage.enter', { stage: 'W1' }),
    ]);

    expect(checkPaidCall(state, call)).toEqual({
      ok: false,
      code: 'concept_gate_not_passed',
      message:
        'No paid call before the concept and budget are approved ($3.00 for example refused).',
    });
  });

  it('keeps refusing after a rejected concept gate turns auto and the run moves on', () => {
    const state = fold([
      ev('run.start', { title: 'T', size: 'standard', budget_usd: 20, gates: 'checkpoints' }),
      ev('stage.enter', { stage: 'W1' }),
      ev('gate.resolve', { gate: 'concept-and-budget', answer: 'reject' }, { by: 'user' }),
      ev('gates.set', { preset: 'autopilot' }, { by: 'user' }),
      ev('stage.enter', { stage: 'W2' }),
    ]);

    expect(isGatePassed(state, 'concept-and-budget', { paidGeneration: true })).toBe(false);
    expect(checkPaidCall(state, call)).toMatchObject({
      ok: false,
      code: 'concept_gate_not_passed',
    });
  });

  it('refuses a call that would take settled plus reserved spend over the budget', () => {
    const state = fold([
      ...approvedRun({ budgetUsd: 20 }),
      ev('spend.reserve', { call: 'c1', provider: 'example', usd: 12 }),
      ev('spend.settle', { call: 'c1', usd: 12 }),
      ev('spend.reserve', { call: 'c2', provider: 'other', usd: 6 }),
    ]);

    expect(checkPaidCall(state, { provider: 'example', usd: 2 })).toEqual({ ok: true });
    expect(checkPaidCall(state, { provider: 'example', usd: 2.5 })).toEqual({
      ok: false,
      code: 'over_budget',
      message:
        '$2.50 for example would bring the run to $20.50, over its $20.00 budget ($18.00 already spent or reserved).',
    });
  });

  it('allows a call that reaches the budget exactly, despite float sums', () => {
    const state = fold([
      ...approvedRun({ budgetUsd: 20 }),
      ev('spend.reserve', { call: 'c1', provider: 'example', usd: 4.8 }),
      ev('spend.reserve', { call: 'c2', provider: 'example', usd: 1.2 }),
    ]);

    expect(checkPaidCall(state, { provider: 'example', usd: 14 })).toEqual({ ok: true });
  });

  it('refuses a call over the cap of its provider and ignores other providers', () => {
    const state = fold([
      ...approvedRun({ budgetUsd: 100 }),
      ev('spend.reserve', { call: 'c1', provider: 'example', usd: 4 }),
      ev('spend.settle', { call: 'c1', usd: 4 }),
      ev('spend.reserve', { call: 'c2', provider: 'example', usd: 3 }),
      ev('spend.reserve', { call: 'c3', provider: 'other', usd: 9 }),
      ev('spend.release', { call: 'c3' }),
    ]);
    const caps = { example: 10, other: 1 };

    expect(checkPaidCall(state, { provider: 'example', usd: 3 }, caps)).toEqual({ ok: true });
    expect(checkPaidCall(state, { provider: 'example', usd: 4 }, caps)).toEqual({
      ok: false,
      code: 'over_provider_cap',
      message:
        '$4.00 for example would bring it to $11.00, over its $10.00 cap ($7.00 already spent or reserved).',
    });
    expect(checkPaidCall(state, { provider: 'third', usd: 50 }, caps)).toEqual({ ok: true });
  });

  it('refuses every call on a stopped or ended run', () => {
    const stopped = fold([...approvedRun(), ev('run.stop', {}, { by: 'user' })]);
    const ended = fold([...approvedRun(), ev('run.end', {})]);

    expect(checkPaidCall(stopped, call)).toMatchObject({ ok: false, code: 'run_stopped' });
    expect(checkPaidCall(ended, call)).toMatchObject({ ok: false, code: 'run_stopped' });
  });

  it('refuses calls after a promise swap until the concept and budget are approved again', () => {
    const swapped = [...approvedRun(), ev('promise.lock', { ...PROMISE, length_s: 60 })];
    const reapproved = [
      ...swapped,
      ev('gate.resolve', { gate: 'concept-and-budget', answer: 'approve' }, { by: 'user' }),
    ];

    expect(checkPaidCall(fold(swapped), call)).toMatchObject({
      ok: false,
      code: 'promise_swapped',
    });
    expect(checkPaidCall(fold(reapproved), call)).toEqual({ ok: true });
  });

  it('does not count a lock with the same promise as a swap', () => {
    const state = fold([...approvedRun(), ev('promise.lock', PROMISE)]);

    expect(checkPaidCall(state, call)).toEqual({ ok: true });
  });
});

describe('checkPaidCall property', () => {
  const cents = (max: number) => fc.integer({ min: 0, max }).map((c) => c / 100);

  it('never allows a call that takes settled plus reserved spend over the budget', () => {
    fc.assert(
      fc.property(
        cents(5_000),
        fc.array(
          fc.record({ usd: cents(2_000), outcome: fc.constantFrom('settle', 'keep', 'release') }),
          { maxLength: 8 },
        ),
        cents(3_000),
        (budget, calls, usd) => {
          const events = approvedRun({ budgetUsd: budget });
          calls.forEach((c, i) => {
            const id = `c${i}`;
            events.push(ev('spend.reserve', { call: id, provider: 'example', usd: c.usd }));
            if (c.outcome === 'settle') events.push(ev('spend.settle', { call: id, usd: c.usd }));
            if (c.outcome === 'release') events.push(ev('spend.release', { call: id }));
          });
          const committedCents = calls
            .filter((c) => c.outcome !== 'release')
            .reduce((sum, c) => sum + Math.round(c.usd * 100), 0);

          const decision = checkPaidCall(fold(events), { provider: 'example', usd });

          const overCents = committedCents + Math.round(usd * 100) > Math.round(budget * 100);
          expect(decision.ok).toBe(!overCents);
        },
      ),
    );
  });
});
