import { describe, expect, it } from 'vitest';
import { type Author, type GatePreset, type KnownEvent, fold } from '../../../src/core/index.js';
import {
  type Gate,
  GATES,
  effectiveGateMode,
  isGatePassed,
  isPaidGeneration,
} from '../../../src/core/rules/index.js';
import { PROMISE, ev, sampleRun } from '../builders.js';

function started(gates: GatePreset) {
  return ev('run.start', { title: 'T', size: 'standard', budget_usd: 10, gates }, { by: 'user' });
}

// A run whose locked promise uses the local provider: its generation is free.
const free = (events: KnownEvent[]) => [
  ...events,
  ev('promise.lock', { ...PROMISE, provider: 'local' }),
];
// A run whose locked promise uses a paid provider.
const paid = (events: KnownEvent[]) => [...events, ev('promise.lock', PROMISE)];

// The "Gates as toggles" table of the design: Steer, Checkpoints (paid, free), Autopilot.
const DESIGN_TABLE: [Gate, string, string, string, string][] = [
  ['brief', 'ask', 'auto', 'auto', 'auto'],
  ['concept-and-budget', 'ask', 'ask', 'ask', 'auto'],
  ['storyboard', 'ask', 'ask', 'auto', 'auto'],
  ['pilot-take', 'ask', 'auto', 'auto', 'auto'],
  ['version', 'ask', 'auto', 'auto', 'auto'],
  ['final', 'ask', 'ask', 'ask', 'auto'],
];

describe('isPaidGeneration', () => {
  it('is true before a promise is locked, and follows the provider of the locked promise', () => {
    expect(isPaidGeneration(fold([started('checkpoints')]))).toBe(true);
    expect(isPaidGeneration(fold(paid([started('checkpoints')])))).toBe(true);
    expect(isPaidGeneration(fold(free([started('checkpoints')])))).toBe(false);
  });
});

describe('effectiveGateMode', () => {
  it('covers every gate of the design table', () => {
    expect(DESIGN_TABLE.map(([gate]) => gate)).toEqual([...GATES]);
  });

  it.each(DESIGN_TABLE)(
    '%s: steer %s, checkpoints %s when paid and %s when free, autopilot %s',
    (gate, steer, checkpointsPaid, checkpointsFree, autopilot) => {
      for (const [preset, mode] of [
        ['steer', steer],
        ['autopilot', autopilot],
      ] as const) {
        expect(effectiveGateMode(fold(paid([started(preset)])), gate)).toBe(mode);
        expect(effectiveGateMode(fold(free([started(preset)])), gate)).toBe(mode);
      }
      expect(effectiveGateMode(fold(paid([started('checkpoints')])), gate)).toBe(checkpointsPaid);
      expect(effectiveGateMode(fold(free([started('checkpoints')])), gate)).toBe(checkpointsFree);
    },
  );

  it('asks at the storyboard under Checkpoints before the promise is locked', () => {
    expect(effectiveGateMode(fold([started('checkpoints')]), 'storyboard')).toBe('ask');
  });

  it('lets a single gate setting win over the preset, until a new preset', () => {
    const events = [
      started('autopilot'),
      ev('gates.set', { gate: 'final', mode: 'ask' }, { by: 'user' }),
      ev('gates.set', { gate: 'concept-and-budget', mode: 'auto' }, { by: 'user' }),
    ];

    expect(effectiveGateMode(fold(events), 'final')).toBe('ask');
    expect(effectiveGateMode(fold(events), 'pilot-take')).toBe('auto');

    const steer = fold([started('steer'), ...events.slice(1)]);
    expect(effectiveGateMode(steer, 'concept-and-budget')).toBe('auto');

    const reset = fold([...events, ev('gates.set', { preset: 'steer' }, { by: 'user' })]);
    expect(effectiveGateMode(reset, 'concept-and-budget')).toBe('ask');
  });

  it('uses Checkpoints before the run sets a preset', () => {
    expect(effectiveGateMode(fold([]), 'final')).toBe('ask');
    expect(effectiveGateMode(fold([]), 'brief')).toBe('auto');
  });
});

describe('isGatePassed', () => {
  function answered(answers: string[], by: Author = 'user', preset: GatePreset = 'steer') {
    return fold([
      started(preset),
      ev('gate.open', {
        gate: 'concept-and-budget',
        title: 'Pick a concept',
        options: ['night-drive', 'notes'],
      }),
      ...answers.map((answer) =>
        ev('gate.resolve', { gate: 'concept-and-budget', answer }, { by }),
      ),
    ]);
  }

  it.each([
    ['approve', true],
    ['night-drive', true],
    ['notes', false],
    ['reject', false],
  ])('an ask gate answered %s by the user has passed: %s', (answer, passed) => {
    expect(isGatePassed(answered([answer]), 'concept-and-budget')).toBe(passed);
  });

  it('passes on the auto answer of the studio', () => {
    expect(isGatePassed(answered(['auto'], 'studio'), 'concept-and-budget')).toBe(true);
  });

  it('does not pass an ask gate on an agent answer', () => {
    expect(isGatePassed(answered(['approve'], 'agent'), 'concept-and-budget')).toBe(false);
    expect(isGatePassed(answered(['approve'], 'studio'), 'concept-and-budget')).toBe(false);
  });

  it('counts an agent answer at an auto gate', () => {
    const state = answered(['notes'], 'agent', 'autopilot');

    expect(isGatePassed(state, 'concept-and-budget')).toBe(false);
  });

  it('does not pass an ask gate with no answer', () => {
    expect(isGatePassed(answered([]), 'concept-and-budget')).toBe(false);
  });

  it('counts only the latest answer of a gate', () => {
    expect(isGatePassed(answered(['notes', 'approve']), 'concept-and-budget')).toBe(true);
    expect(isGatePassed(answered(['night-drive', 'reject']), 'concept-and-budget')).toBe(false);
  });

  it('passes the concept gate of the sample run, answered with the picked concept', () => {
    expect(isGatePassed(fold(sampleRun()), 'concept-and-budget')).toBe(true);
  });

  it('does not pass a gate that is open again after its approval', () => {
    const state = fold([
      started('steer'),
      ev('gate.resolve', { gate: 'concept-and-budget', answer: 'approve' }, { by: 'user' }),
      ev('gate.open', { gate: 'concept-and-budget', title: 'Approve again?', options: [] }),
    ]);

    expect(isGatePassed(state, 'concept-and-budget')).toBe(false);
  });

  it('passes an auto gate once the run enters a stage after the stage the gate closes', () => {
    const inW1 = [started('autopilot'), ev('stage.enter', { stage: 'W1' })];
    const inW2 = [...inW1, ev('stage.enter', { stage: 'W2' })];

    expect(isGatePassed(fold(inW1), 'brief')).toBe(true);
    expect(isGatePassed(fold(inW1), 'concept-and-budget')).toBe(false);
    expect(isGatePassed(fold(inW2), 'concept-and-budget')).toBe(true);
    expect(isGatePassed(fold(inW2), 'storyboard')).toBe(false);
  });

  it('passes the auto gates of the stages a run skips', () => {
    const quick = fold([started('autopilot'), ev('stage.enter', { stage: 'W3' })]);

    expect(isGatePassed(quick, 'concept-and-budget')).toBe(true);
    expect(isGatePassed(quick, 'storyboard')).toBe(true);
    expect(isGatePassed(quick, 'pilot-take')).toBe(false);
  });

  it('does not pass an ask gate on stage progress alone', () => {
    const inW3 = [started('checkpoints'), ev('stage.enter', { stage: 'W3' })];

    expect(isGatePassed(fold(paid(inW3)), 'concept-and-budget')).toBe(false);
    expect(isGatePassed(fold(paid(inW3)), 'storyboard')).toBe(false);
    expect(isGatePassed(fold(free(inW3)), 'storyboard')).toBe(true);
  });
});
