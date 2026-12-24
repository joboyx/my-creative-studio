import { describe, expect, it } from 'vitest';
import { type Author, type GatePreset, type KnownEvent, fold } from '../../../src/core/index.js';
import {
  type Gate,
  GATES,
  effectiveGateMode,
  isFreeRun,
  isGatePassed,
  isPaidGeneration,
} from '../../../src/core/rules/index.js';
import { PROMISE, ev, sampleRun } from '../builders.js';

function started(gates: GatePreset, budget_usd = 10) {
  return ev('run.start', { title: 'T', size: 'standard', budget_usd, gates }, { by: 'user' });
}

// A run whose locked promise uses the local provider: its generation costs nothing.
const local = (events: KnownEvent[]) => [
  ...events,
  ev('promise.lock', { ...PROMISE, provider: 'local' }),
];
// A run whose locked promise uses a paid provider.
const paid = (events: KnownEvent[]) => [...events, ev('promise.lock', PROMISE)];

// The "Gates as toggles" table of the design for a run with a budget: Steer, Checkpoints (paid
// generation, local generation), Autopilot.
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
    expect(isPaidGeneration(fold(local([started('checkpoints')])))).toBe(false);
  });
});

describe('effectiveGateMode', () => {
  it('covers every gate of the design table', () => {
    expect(DESIGN_TABLE.map(([gate]) => gate)).toEqual([...GATES]);
  });

  it.each(DESIGN_TABLE)(
    '%s: steer %s, checkpoints %s when paid and %s when local, autopilot %s',
    (gate, steer, checkpointsPaid, checkpointsLocal, autopilot) => {
      for (const [preset, mode] of [
        ['steer', steer],
        ['autopilot', autopilot],
      ] as const) {
        expect(effectiveGateMode(fold(paid([started(preset)])), gate)).toBe(mode);
        expect(effectiveGateMode(fold(local([started(preset)])), gate)).toBe(mode);
      }
      expect(effectiveGateMode(fold(paid([started('checkpoints')])), gate)).toBe(checkpointsPaid);
      expect(effectiveGateMode(fold(local([started('checkpoints')])), gate)).toBe(checkpointsLocal);
    },
  );

  it.each([...GATES])(
    '%s on a free run: steer asks, checkpoints and autopilot do not, whatever the promise',
    (gate) => {
      for (const events of [(run: KnownEvent[]) => run, local, paid]) {
        expect(effectiveGateMode(fold(events([started('steer', 0)])), gate)).toBe('ask');
        expect(effectiveGateMode(fold(events([started('checkpoints', 0)])), gate)).toBe('auto');
        expect(effectiveGateMode(fold(events([started('autopilot', 0)])), gate)).toBe('auto');
      }
    },
  );

  it('asks at a gate the user set to ask on a free run', () => {
    const state = fold([
      started('checkpoints', 0),
      ev('gates.set', { gate: 'final', mode: 'ask' }, { by: 'user' }),
    ]);

    expect(effectiveGateMode(state, 'final')).toBe('ask');
    expect(effectiveGateMode(state, 'storyboard')).toBe('auto');
  });

  describe('at a gate the user still has a say in, when a Checkpoints run is free', () => {
    const open = ev('gate.open', { gate: 'final', title: 'Ship it?', options: [] });
    const answered = (answer: string) =>
      ev('gate.resolve', { gate: 'final', answer }, { by: 'user' });
    const finalMode = (...events: KnownEvent[]) =>
      effectiveGateMode(fold([started('checkpoints', 0), ...events]), 'final');

    it('asks while the gate is open, also when the budget was lowered to $0 meanwhile', () => {
      const lowered = fold([
        started('checkpoints', 5),
        open,
        ev('budget.set', { usd: 0 }, { by: 'user' }),
      ]);

      expect(finalMode(open)).toBe('ask');
      expect(effectiveGateMode(lowered, 'final')).toBe('ask');
      expect(effectiveGateMode(lowered, 'storyboard')).toBe('auto');
    });

    it.each(['reject', 'notes'])(
      'asks after the user answered %s, until they pass it',
      (answer) => {
        expect(finalMode(open, answered(answer))).toBe('ask');
        expect(finalMode(open, answered(answer), open, answered('approve'))).toBe('auto');
      },
    );

    it('does not ask when the user sets that gate to auto', () => {
      const auto = ev('gates.set', { gate: 'final', mode: 'auto' }, { by: 'user' });

      expect(finalMode(open, answered('reject'), auto)).toBe('auto');
    });
  });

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
    expect(isGatePassed(fold(local(inW3)), 'storyboard')).toBe(true);
  });
});

describe('a budget for a free run', () => {
  const autoPass = (gate: Gate) => ev('gate.resolve', { gate, answer: 'auto' }, { by: 'studio' });
  const raise = (usd = 5) => ev('budget.set', { usd }, { by: 'user' });
  const passes = (events: KnownEvent[]) => {
    const state = fold(events);
    return (['concept-and-budget', 'storyboard'] as const).map((gate) => isGatePassed(state, gate));
  };
  const automatic = (gates: GatePreset) => [
    started(gates, 0),
    autoPass('concept-and-budget'),
    autoPass('storyboard'),
    ev('stage.enter', { stage: 'W3' }),
  ];

  it('ends the automatic passes of the gates that guard money, so they ask', () => {
    expect(passes(automatic('checkpoints'))).toEqual([true, true]);
    expect(passes([...automatic('checkpoints'), raise()])).toEqual([false, false]);
  });

  it('keeps a pass the user gave', () => {
    const approved = ev(
      'gate.resolve',
      { gate: 'concept-and-budget', answer: 'approve' },
      { by: 'user' },
    );

    expect(passes([...automatic('checkpoints'), approved, raise()])).toEqual([true, false]);
  });

  it('keeps the automatic passes under Autopilot, until a preset that asks', () => {
    const events = [...automatic('autopilot'), raise()];
    const asking = ev('gates.set', { preset: 'checkpoints' }, { by: 'user' });

    expect(passes(events)).toEqual([true, true]);
    expect(passes([...events, asking])).toEqual([false, false]);
  });

  it('keeps the automatic passes recorded while the run had a budget', () => {
    const events = [
      started('autopilot', 5),
      autoPass('concept-and-budget'),
      autoPass('storyboard'),
      raise(9),
      ev('gates.set', { preset: 'checkpoints' }, { by: 'user' }),
    ];

    expect(passes(events)).toEqual([true, true]);
  });

  it('leaves the passes of an ended run as they are', () => {
    const events = [...automatic('checkpoints'), ev('run.end', {})];

    expect(passes([...events, raise()])).toEqual(passes(events));
  });
});

describe('isFreeRun', () => {
  it('is true only for a known budget of $0', () => {
    expect(isFreeRun(fold([started('checkpoints', 0)]))).toBe(true);
    expect(isFreeRun(fold([started('checkpoints', 5)]))).toBe(false);
    expect(isFreeRun(fold([]))).toBe(false);
  });
});
