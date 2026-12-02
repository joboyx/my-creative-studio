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
        'No paid call before the user approves the concept and budget ($3.00 for example refused); ask the user at the gate: mycs gate open concept-and-budget --title <question>, then mycs wait.',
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

    expect(isGatePassed(state, 'concept-and-budget')).toBe(false);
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
        '$2.50 for example would bring the run to $20.50, over its $20.00 budget ($18.00 already spent or reserved); ask the user to raise it: mycs budget set <usd> --by user.',
    });
  });

  it('uses the latest budget the user set', () => {
    const state = fold([
      ...approvedRun({ budgetUsd: 5 }),
      ev('budget.set', { usd: 30 }, { by: 'user' }),
    ]);

    expect(state.budgetUsd).toBe(30);
    expect(checkPaidCall(state, { provider: 'example', usd: 25 })).toEqual({ ok: true });
  });

  it('refuses while the run is paused, and after resume allows again', () => {
    const paused = [...approvedRun(), ev('run.pause', {}, { by: 'user' })];

    expect(checkPaidCall(fold(paused), call)).toMatchObject({ ok: false, code: 'run_paused' });
    expect(checkPaidCall(fold([...paused, ev('run.resume', {}, { by: 'user' })]), call)).toEqual({
      ok: true,
    });
  });

  it('refuses every paid call in a quick job', () => {
    const quick = fold([
      ev('run.start', { title: 'T', size: 'quick', budget_usd: 20, gates: 'autopilot' }),
      ev('stage.enter', { stage: 'W3' }),
    ]);

    expect(checkPaidCall(quick, call)).toEqual({
      ok: false,
      code: 'size_quick',
      message:
        'Paid generation needs a standard or full job; start a new run with --size standard.',
    });
  });

  it('refuses while production is stopped, and names the stop', () => {
    const failed = (asset: string, id: string) => [
      ev('asset.add', { asset, slot: 'shot1' }, { by: 'studio' }),
      ev('check', { id, asset, kind: 'measured', name: 'duration', verdict: 'fail' }),
    ];
    const state = fold([...approvedRun(), ...failed('as_a', 'ck_a'), ...failed('as_b', 'ck_b')]);

    expect(checkPaidCall(state, call)).toMatchObject({
      ok: false,
      code: 'production_stopped',
      message: expect.stringContaining('The last 2 takes for shot1 failed their checks'),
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
        '$4.00 for example would bring it to $11.00, over its $10.00 cap ($7.00 already spent or reserved); ask the user to raise spend_caps.example in the home settings.json.',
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

/*
 * The events the CLI can write in a run whose concept gate asks (Steer or Checkpoints, never set
 * to auto) when the user never answers that gate: any stage, any gate opened, agent answers to
 * any gate, user answers to the other gates, promise locks, budgets, pauses and spend. The studio
 * writes its `auto` answer only at an auto gate, so the concept gate gets none here.
 */
const otherGate = fc.constantFrom('brief', 'storyboard', 'pilot-take', 'version', 'final');
const anyGate = fc.oneof(otherGate, fc.constant('concept-and-budget'));
const cliEvent = fc.oneof(
  fc
    .constantFrom('W0', 'W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7')
    .map((stage) => ev('stage.enter', { stage })),
  fc
    .record({ gate: anyGate, options: fc.array(fc.constantFrom('approve', 'night-drive')) })
    .map(({ gate, options }) => ev('gate.open', { gate, title: 'Q', options })),
  fc
    .record({ gate: anyGate, answer: fc.constantFrom('approve', 'night-drive', 'auto') })
    .map((data) => ev('gate.resolve', data, { by: 'agent' })),
  fc
    .record({ gate: otherGate, answer: fc.constantFrom('approve', 'auto') })
    .map((data) => ev('gate.resolve', data, { by: 'user' })),
  fc
    .record({ gate: otherGate, mode: fc.constantFrom('ask', 'auto') })
    .map((data) => ev('gates.set', data, { by: 'user' })),
  fc
    .constantFrom('example', 'local')
    .map((provider) => ev('promise.lock', { ...PROMISE, provider })),
  cents(5_000).map((usd) => ev('budget.set', { usd }, { by: 'user' })),
  fc.constantFrom('run.pause', 'run.resume').map((type) => ev(type, {}, { by: 'user' })),
  cents(500).map((usd) => ev('spend.reserve', { call: 'c1', provider: 'example', usd })),
);

function cents(max: number) {
  return fc.integer({ min: 0, max }).map((c) => c / 100);
}

describe('checkPaidCall property', () => {
  it('never allows a paid call while the user has not answered an asking concept gate', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('steer', 'checkpoints'),
        fc.array(cliEvent, { maxLength: 30 }),
        (gates, events) => {
          const start = ev('run.start', { title: 'T', size: 'standard', budget_usd: 50, gates });

          const decision = checkPaidCall(fold([start, ...events]), { provider: 'example', usd: 0 });

          expect(decision.ok).toBe(false);
        },
      ),
    );
  });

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
