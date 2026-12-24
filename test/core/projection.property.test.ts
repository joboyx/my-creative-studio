import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type RunState,
  type StudioEvent,
  apply,
  emptyRunState,
  fold,
  foldInto,
  parseEventLine,
  stateAt,
} from '../../src/core/index.js';
import { ev, unknownEv } from './builders.js';

// Small id pools, so generated events often hit the same gate, call, asset, check or note.
const gate = fc.constantFrom('brief', 'concept-and-budget', 'storyboard', 'pilot-take');
const call = fc.constantFrom('c1', 'c2', 'c3');
const asset = fc.constantFrom('as_a', 'as_b', 'as_c');
const usd = fc.integer({ min: 0, max: 10_000 }).map((cents) => cents / 100);
const by = fc.constantFrom('agent', 'user', 'studio');
const work = fc.constantFrom('wk_1', 'wk_2', 'wk_3');
const part = fc.constantFrom('main', 'square', 'shot1');

const anyEvent: fc.Arbitrary<() => StudioEvent> = fc.oneof(
  fc
    .record({
      title: fc.string(),
      size: fc.constantFrom('quick', 'standard', 'full'),
      budget_usd: usd,
      gates: fc.constantFrom('steer', 'checkpoints', 'autopilot'),
    })
    .map((data) => () => ev('run.start', data)),
  fc
    .constantFrom('W0', 'W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7')
    .map((stage) => () => ev('stage.enter', { stage })),
  fc
    .constantFrom('run.pause', 'run.resume', 'run.stop', 'run.end')
    .map((type) => () => ev(type, {})),
  fc.record({ note: fc.constantFrom('nt_1', 'nt_2'), author: by }).map(
    ({ note, author }) =>
      () =>
        ev('run.reopen', { note }, { by: author }),
  ),
  fc.string().map((target) => () => ev('share.push', { target })),
  usd.map((value) => () => ev('budget.set', { usd: value }, { by: 'user' })),
  fc
    .record({ gate, title: fc.string(), options: fc.array(fc.string(), { maxLength: 3 }) })
    .map((data) => () => ev('gate.open', data)),
  fc.record({ gate, answer: fc.string(), by }).map(
    ({ by: author, ...data }) =>
      () =>
        ev('gate.resolve', data, { by: author }),
  ),
  fc
    .oneof(
      fc.record({ gate, mode: fc.constantFrom('ask', 'auto') }),
      fc.record({ preset: fc.constantFrom('steer', 'checkpoints', 'autopilot') }),
    )
    .map((data) => () => ev('gates.set', data, { by: 'user' })),
  fc
    .record({ id: fc.constantFrom('brief', 'vo'), body: fc.jsonValue() })
    .map((data) => () => ev('doc.put', { block: 'card', ...data })),
  fc.string().map((text) => () => ev('say', { text })),
  fc.string().map((message) => () => ev('warn', { source: 'hook', message })),
  fc.record({ asset, slot: fc.option(fc.constantFrom('shot1', 'shot2'), { nil: undefined }) }).map(
    ({ asset: id, slot }) =>
      () =>
        ev('asset.add', slot === undefined ? { asset: id } : { asset: id, slot }),
  ),
  fc
    .record({
      model: fc.constantFrom('video-1', 'video-2'),
      length_s: fc.constantFrom(15, 30),
    })
    .map(
      (data) => () =>
        ev('promise.lock', { provider: 'example', format: '9:16', motion: 'live action', ...data }),
    ),
  fc
    .record({ asset, status: fc.constantFrom('draft', 'picked', 'rejected') })
    .map((data) => () => ev('asset.status', data)),
  fc
    .record({
      deliverable: fc.constantFrom('main', 'square'),
      version: fc.integer({ min: 1, max: 5 }),
      asset,
    })
    .map((data) => () => ev('version.add', data)),
  fc
    .record({
      id: fc.constantFrom('ck_1', 'ck_2'),
      verdict: fc.constantFrom('pass', 'fail', 'not_run'),
    })
    .map((data) => () => ev('check', { ...data, kind: 'measured', name: 'duration' })),
  fc
    .record({ call, usd })
    .map((data) => () => ev('spend.reserve', { ...data, provider: 'example' })),
  fc.record({ call, usd }).map(
    (data) => () =>
      ev('spend.reserve', {
        ...data,
        provider: 'example',
        model: 'video-1',
        capability: 'video.generate',
        owner: { pid: 4242, host: 'abc123' },
      }),
  ),
  fc.record({ call, usd }).map((data) => () => ev('spend.settle', data)),
  fc
    .record({ call, usd, basis: fc.constantFrom('provider', 'cost_model', 'reserved') })
    .map((data) => () => ev('spend.settle', data)),
  call.map((id) => () => ev('spend.release', { call: id })),
  fc
    .record({ note: fc.constantFrom('nt_1', 'nt_2'), text: fc.string() })
    .map((data) => () => ev('note.add', data, { by: 'user' })),
  fc
    .record({ note: fc.constantFrom('nt_1', 'nt_2'), text: fc.string() })
    .map((data) => () => ev('note.answer', data)),
  fc
    .record(
      { work, tool: fc.constant('video.cut'), title: fc.string({ minLength: 1 }), part },
      { requiredKeys: ['work'] },
    )
    .map((data) => () => ev('work.start', { ...data, owner: { pid: 4242, host: 'abc123' } })),
  fc
    .record(
      {
        work,
        outcome: fc.constantFrom('done', 'failed', 'dropped', 'lost'),
        reason: fc.string({ minLength: 1 }),
      },
      { requiredKeys: ['work', 'outcome'] },
    )
    .map((data) => () => ev('work.end', data)),
  fc
    .record({ asset, part }, { requiredKeys: ['asset'] })
    .map((data) => () => ev('output.show', data)),
  part.map((id) => () => ev('output.show', { text: 'A hook', part: id })),
  fc.constant(() => unknownEv('shot.plan', { shots: 2 })),
);

// Each generated event goes through the reader, so the sequence is one a real log can hold.
const eventLog = fc
  .array(anyEvent, { maxLength: 40 })
  .map((makers) => makers.map((make, index) => parseEventLine(JSON.stringify(make()), index + 1)));

describe('fold speed', () => {
  it('folds 50k events in under 1 s', () => {
    const events: StudioEvent[] = [];
    for (let i = 0; i < 50_000; i += 1) {
      events.push(
        i % 2 === 0
          ? ev('say', { text: `line ${i}` })
          : ev('spend.reserve', { call: `c${i}`, provider: 'example', usd: 0.01 }),
      );
    }

    const started = performance.now();
    const state = fold(events);
    const elapsed = performance.now() - started;

    expect(state.feed).toHaveLength(50_000);
    expect(elapsed).toBeLessThan(1000);
  });
});

describe('projection properties', () => {
  it('fold equals applying the events one at a time, and stateAt(all) equals fold', () => {
    fc.assert(
      fc.property(eventLog, (events) => {
        let state = emptyRunState();
        for (const event of events) state = apply(state, event);

        expect(fold(events)).toEqual(state);
        expect(stateAt(events, events.length)).toEqual(fold(events));
      }),
    );
  });

  it('folding on from a JSON copy of a fold equals folding the whole log', () => {
    fc.assert(
      fc.property(eventLog, fc.nat(), fc.constantFrom(undefined, 'r1'), (events, cut, runId) => {
        const at = cut % (events.length + 1);
        const kept = JSON.parse(JSON.stringify(fold(events.slice(0, at), runId))) as RunState;

        expect(foldInto(kept, events.slice(at), runId)).toEqual(fold(events, runId));
      }),
    );
  });

  it('apply never changes the state it is given', () => {
    fc.assert(
      fc.property(eventLog, (events) => {
        let state = emptyRunState();
        for (const event of events) {
          const before = structuredClone(state);
          const next = apply(state, event);
          expect(state).toEqual(before);
          state = next;
        }
      }),
    );
  });
});
