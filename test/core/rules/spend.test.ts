import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type Author,
  type GateMode,
  type GatePreset,
  type KnownEvent,
  type Stage,
  apply,
  emptyRunState,
  fold,
} from '../../../src/core/index.js';
import {
  AUTO,
  type Gate,
  checkPaidCall,
  effectiveGateMode,
  isGatePassed,
  isPassingAnswer,
} from '../../../src/core/rules/index.js';
import { PROMISE, approvedRun, ev } from '../builders.js';

const call = { provider: 'example', usd: 3 };

describe('checkPaidCall', () => {
  it('allows a call within the budget after the concept and budget are approved', () => {
    expect(checkPaidCall(fold(approvedRun()), call)).toEqual({ ok: true });
  });

  it('refuses any paid call before the concept-and-budget gate passes', () => {
    const state = fold([
      ev(
        'run.start',
        { title: 'T', size: 'standard', budget_usd: 20, gates: 'checkpoints' },
        { by: 'user' },
      ),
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
      ev(
        'run.start',
        { title: 'T', size: 'standard', budget_usd: 20, gates: 'checkpoints' },
        { by: 'user' },
      ),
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
        '$4.00 for example would bring it to $11.00 in this run, over its $10.00 cap per run ($7.00 already spent or reserved in this run); ask the user to raise spend_caps.example in the home settings.json.',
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
 * A generation call of a paid tool: the promise (example / video-1, a video.generate model in the
 * list) binds calls for video.generate.
 */
function generation(
  capability: string,
  models: string[],
  promiseCapability: string | null = 'video.generate',
) {
  return { capability, models, promiseCapability };
}

describe('checkPaidCall and the locked promise', () => {
  it('allows a generation call with the promised provider and model, by either of its names', () => {
    const state = fold(approvedRun());

    expect(
      checkPaidCall(state, {
        provider: 'Example',
        usd: 1,
        generation: generation('video.generate', ['example-video-1', 'video-1']),
      }),
    ).toEqual({ ok: true });
  });

  it('refuses a generation call before any promise is locked', () => {
    const state = fold(approvedRun().filter((event) => event.type !== 'promise.lock'));

    expect(
      checkPaidCall(state, {
        provider: 'example',
        usd: 1,
        generation: generation('video.generate', ['video-1']),
      }),
    ).toEqual({
      ok: false,
      code: 'promise_not_locked',
      message:
        'No paid generation before the promise is locked ($1.00 for example refused); lock it at W1: mycs promise lock --provider <provider> --model <model> --length <s> --format <format> --motion <motion>.',
    });
  });

  it('refuses another model for the promised capability and names the gate to reopen', () => {
    const state = fold(approvedRun());

    expect(
      checkPaidCall(state, {
        provider: 'example',
        usd: 2,
        generation: generation('video.generate', ['example-video-2', 'video-2']),
      }),
    ).toEqual({
      ok: false,
      code: 'promise_mismatch',
      message:
        'The locked promise is example/video-1; example/example-video-2 would swap it ($2.00 for example refused). Use the promised model, or reopen the gate: lock the new promise (mycs promise lock --provider <provider> --model <model> --length <s> --format <format> --motion <motion>), then ask the user at the concept-and-budget gate.',
    });
  });

  it('refuses another provider with the same model name', () => {
    const state = fold(approvedRun());

    expect(
      checkPaidCall(state, {
        provider: 'other',
        usd: 2,
        generation: generation('video.generate', ['video-1']),
      }),
    ).toMatchObject({ ok: false, code: 'promise_mismatch' });
  });

  it('allows a generation call for a capability the promise does not cover', () => {
    const state = fold(approvedRun());

    expect(
      checkPaidCall(state, {
        provider: 'voices',
        usd: 0.5,
        generation: generation('speech.generate', ['voice-1']),
      }),
    ).toEqual({ ok: true });
  });

  it('binds every generation call when the promised model is not in the model list', () => {
    const state = fold(approvedRun());

    expect(
      checkPaidCall(state, {
        provider: 'voices',
        usd: 0.5,
        generation: generation('speech.generate', ['voice-1'], null),
      }),
    ).toMatchObject({ ok: false, code: 'promise_mismatch' });
  });

  it('allows the new model after the swap is locked and the user approves again', () => {
    const swapped = [...approvedRun(), ev('promise.lock', { ...PROMISE, model: 'video-2' })];
    const newModel = {
      provider: 'example',
      usd: 2,
      generation: generation('video.generate', ['video-2']),
    };

    expect(checkPaidCall(fold(swapped), newModel)).toMatchObject({
      ok: false,
      code: 'promise_swapped',
    });
    expect(
      checkPaidCall(
        fold([
          ...swapped,
          ev('gate.resolve', { gate: 'concept-and-budget', answer: 'approve' }, { by: 'user' }),
        ]),
        newModel,
      ),
    ).toEqual({ ok: true });
  });

  it('does not bind a reservation made by hand (no generation)', () => {
    const state = fold(approvedRun().filter((event) => event.type !== 'promise.lock'));

    expect(checkPaidCall(state, { provider: 'other', usd: 1 })).toEqual({ ok: true });
  });
});

/*
 * Every event the CLI can write in a run, each with a random author (`--by agent` or
 * `--by user`): run starts and gate settings with every preset and mode, budgets, pauses and
 * resumes, stages, gates opened and answered, promise locks, spend and talk.
 */
const by = fc.constantFrom<Author>('agent', 'user');
const preset = fc.constantFrom<GatePreset>('steer', 'checkpoints', 'autopilot');
const someGate = fc.constantFrom('brief', 'concept-and-budget', 'storyboard', 'final');
const cliEvent: fc.Arbitrary<KnownEvent> = fc.oneof(
  fc
    .record({ by, gates: preset })
    .map(({ by, gates }) =>
      ev('run.start', { title: 'T', size: 'standard', budget_usd: 50, gates }, { by }),
    ),
  fc.record({ by, preset }).map(({ by, preset }) => ev('gates.set', { preset }, { by })),
  fc
    .record({ by, gate: someGate, mode: fc.constantFrom<GateMode>('ask', 'auto') })
    .map(({ by, gate, mode }) => ev('gates.set', { gate, mode }, { by })),
  fc.record({ by, usd: cents(5_000) }).map(({ by, usd }) => ev('budget.set', { usd }, { by })),
  fc
    .record({ by, type: fc.constantFrom('run.pause', 'run.resume') })
    .map(({ by, type }) => ev(type, {}, { by })),
  fc.constantFrom<Stage>('W0', 'W1', 'W2', 'W3').map((stage) => ev('stage.enter', { stage })),
  someGate.map((gate) => ev('gate.open', { gate, title: 'Q', options: ['approve', 'concept-a'] })),
  fc
    .record({
      by,
      gate: someGate,
      answer: fc.constantFrom('approve', 'concept-a', 'auto', 'notes'),
    })
    .map(({ by, gate, answer }) => ev('gate.resolve', { gate, answer }, { by })),
  fc
    .constantFrom('example', 'local')
    .map((provider) => ev('promise.lock', { ...PROMISE, provider })),
  cents(500).map((usd) =>
    ev('spend.reserve', { call: 'c1', provider: 'example', usd }, { by: 'studio' }),
  ),
  fc.string().map((text) => ev('say', { text })),
);

/*
 * Turns the generated events into the log the CLI would write: an answer needs an open gate, and
 * opening a gate in `auto` mode writes the studio's `auto` answer instead.
 */
function cliLog(candidates: readonly KnownEvent[]): KnownEvent[] {
  const log: KnownEvent[] = [];
  let state = emptyRunState();
  for (const candidate of candidates) {
    let written = candidate;
    if (candidate.type === 'gate.open') {
      const gate = candidate.data.gate as Gate;
      if (effectiveGateMode(state, gate) === 'auto') {
        written = ev('gate.resolve', { gate, answer: AUTO }, { by: 'studio' });
      }
    } else if (candidate.type === 'gate.resolve') {
      if (!state.openGates.some((open) => open.gate === candidate.data.gate)) continue;
    }
    log.push(written);
    state = apply(state, written);
  }
  return log;
}

/*
 * Tells whether the user decided about money in the log: a user answer that passes the
 * concept-and-budget gate while it was open and asking, or a user setting (run start or gate
 * setting) that turns that gate to auto.
 */
function userDecided(log: readonly KnownEvent[]): boolean {
  let before = emptyRunState();
  for (const event of log) {
    if (event.by === 'user') {
      if (
        event.type === 'gate.resolve' &&
        event.data.gate === 'concept-and-budget' &&
        isPassingAnswer(event.data.answer) &&
        before.openGates.some((open) => open.gate === 'concept-and-budget') &&
        effectiveGateMode(before, 'concept-and-budget') === 'ask'
      ) {
        return true;
      }
      if (event.type === 'run.start' && event.data.gates === 'autopilot') return true;
      if (event.type === 'gates.set') {
        if ('preset' in event.data && event.data.preset === 'autopilot') return true;
        if ('gate' in event.data && event.data.gate === 'concept-and-budget') {
          if (event.data.mode === 'auto') return true;
        }
      }
    }
    before = apply(before, event);
  }
  return false;
}

function cents(max: number) {
  return fc.integer({ min: 0, max }).map((c) => c / 100);
}

describe('checkPaidCall property', () => {
  it('never allows a paid call unless the user approved the concept and budget or set that gate to auto', () => {
    fc.assert(
      fc.property(fc.array(cliEvent, { maxLength: 40 }), (candidates) => {
        const log = cliLog(candidates);

        const decision = checkPaidCall(fold(log), { provider: 'example', usd: 0 });

        if (decision.ok) expect(userDecided(log)).toBe(true);
      }),
      { numRuns: 500 },
    );
  });

  it('never allows a generation call unless the user approved the money and the call keeps the promise', () => {
    const models = fc.constantFrom('video-1', 'video-2');
    const capability = fc.constantFrom('video.generate', 'speech.generate');
    fc.assert(
      fc.property(
        fc.array(cliEvent, { maxLength: 40 }),
        fc.record({ model: models, capability, provider: fc.constantFrom('example', 'local') }),
        (candidates, generated) => {
          const log = cliLog(candidates);
          const state = fold(log);

          const decision = checkPaidCall(state, {
            provider: generated.provider,
            usd: 0,
            generation: {
              capability: generated.capability,
              models: [generated.model],
              promiseCapability: 'video.generate',
            },
          });

          if (!decision.ok) return;
          expect(userDecided(log)).toBe(true);
          expect(state.promise).not.toBeNull();
          if (generated.capability === 'video.generate') {
            expect(state.promise).toMatchObject({
              provider: generated.provider,
              model: generated.model,
            });
          }
        },
      ),
      { numRuns: 500 },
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
        fc.boolean(),
        (budget, calls, usd, viaTool) => {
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

          // A paid tool's generation call, for the promised model, obeys the same budget.
          const decision = checkPaidCall(fold(events), {
            provider: 'example',
            usd,
            ...(viaTool
              ? {
                  generation: {
                    capability: 'video.generate',
                    models: ['video-1'],
                    promiseCapability: 'video.generate',
                  },
                }
              : {}),
          });

          // A free run ($0) makes no paid call, also not one estimated at $0.
          const overCents = committedCents + Math.round(usd * 100) > Math.round(budget * 100);
          expect(decision.ok).toBe(budget > 0 && !overCents);
        },
      ),
    );
  });
});
