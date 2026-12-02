import { describe, expect, it } from 'vitest';
import { type GatePreset, fold } from '../../../src/core/index.js';
import {
  type Gate,
  GATES,
  effectiveGateMode,
  isGatePassed,
} from '../../../src/core/rules/index.js';
import { ev, sampleRun } from '../builders.js';

function started(gates: GatePreset) {
  return ev('run.start', { title: 'T', size: 'standard', budget_usd: 10, gates });
}

const paid = { paidGeneration: true };
const free = { paidGeneration: false };

// The "Gates as toggles" table of the design: Steer, Checkpoints (paid, free), Autopilot.
const DESIGN_TABLE: [Gate, string, string, string, string][] = [
  ['brief', 'ask', 'auto', 'auto', 'auto'],
  ['concept-and-budget', 'ask', 'ask', 'ask', 'auto'],
  ['storyboard', 'ask', 'ask', 'auto', 'auto'],
  ['pilot-take', 'ask', 'auto', 'auto', 'auto'],
  ['version', 'ask', 'auto', 'auto', 'auto'],
  ['final', 'ask', 'ask', 'ask', 'auto'],
];

describe('effectiveGateMode', () => {
  it('covers every gate of the design table', () => {
    expect(DESIGN_TABLE.map(([gate]) => gate)).toEqual([...GATES]);
  });

  it.each(DESIGN_TABLE)(
    '%s: steer %s, checkpoints %s when paid and %s when free, autopilot %s',
    (gate, steer, checkpointsPaid, checkpointsFree, autopilot) => {
      expect(effectiveGateMode(fold([started('steer')]), gate, paid)).toBe(steer);
      expect(effectiveGateMode(fold([started('steer')]), gate, free)).toBe(steer);
      expect(effectiveGateMode(fold([started('checkpoints')]), gate, paid)).toBe(checkpointsPaid);
      expect(effectiveGateMode(fold([started('checkpoints')]), gate, free)).toBe(checkpointsFree);
      expect(effectiveGateMode(fold([started('autopilot')]), gate, paid)).toBe(autopilot);
      expect(effectiveGateMode(fold([started('autopilot')]), gate, free)).toBe(autopilot);
    },
  );

  it('lets a single gate setting win over the preset, until a new preset', () => {
    const events = [
      started('autopilot'),
      ev('gates.set', { gate: 'final', mode: 'ask' }, { by: 'user' }),
      ev('gates.set', { gate: 'concept-and-budget', mode: 'auto' }, { by: 'user' }),
    ];

    expect(effectiveGateMode(fold(events), 'final', paid)).toBe('ask');
    expect(effectiveGateMode(fold(events), 'pilot-take', paid)).toBe('auto');

    const steer = fold([started('steer'), ...events.slice(1)]);
    expect(effectiveGateMode(steer, 'concept-and-budget', paid)).toBe('auto');

    const reset = fold([...events, ev('gates.set', { preset: 'steer' }, { by: 'user' })]);
    expect(effectiveGateMode(reset, 'concept-and-budget', paid)).toBe('ask');
  });

  it('uses Checkpoints before the run sets a preset', () => {
    expect(effectiveGateMode(fold([]), 'final', paid)).toBe('ask');
    expect(effectiveGateMode(fold([]), 'brief', paid)).toBe('auto');
  });
});

describe('isGatePassed', () => {
  function answered(...answers: string[]) {
    return fold([
      started('steer'),
      ev('gate.open', {
        gate: 'concept-and-budget',
        title: 'Pick a concept',
        options: ['night-drive', 'notes'],
      }),
      ...answers.map((answer) =>
        ev('gate.resolve', { gate: 'concept-and-budget', answer }, { by: 'user' }),
      ),
    ]);
  }

  it.each([
    ['approve', true],
    ['auto', true],
    ['night-drive', true],
    ['notes', false],
    ['reject', false],
  ])('an ask gate answered %s has passed: %s', (answer, passed) => {
    expect(isGatePassed(answered(answer), 'concept-and-budget', paid)).toBe(passed);
  });

  it('does not pass an ask gate with no answer', () => {
    expect(isGatePassed(answered(), 'concept-and-budget', paid)).toBe(false);
  });

  it('counts only the latest answer of a gate', () => {
    expect(isGatePassed(answered('notes', 'approve'), 'concept-and-budget', paid)).toBe(true);
    expect(isGatePassed(answered('night-drive', 'reject'), 'concept-and-budget', paid)).toBe(false);
  });

  it('passes the concept gate of the sample run, answered with the picked concept', () => {
    expect(isGatePassed(fold(sampleRun()), 'concept-and-budget', paid)).toBe(true);
  });

  it('does not pass a gate that is open again after its approval', () => {
    const state = fold([
      started('steer'),
      ev('gate.resolve', { gate: 'concept-and-budget', answer: 'approve' }, { by: 'user' }),
      ev('gate.open', { gate: 'concept-and-budget', title: 'Approve again?', options: [] }),
    ]);

    expect(isGatePassed(state, 'concept-and-budget', paid)).toBe(false);
  });

  it('passes an auto gate once the run enters a stage after the stage the gate closes', () => {
    const inW1 = [started('autopilot'), ev('stage.enter', { stage: 'W1' })];
    const inW2 = [...inW1, ev('stage.enter', { stage: 'W2' })];

    expect(isGatePassed(fold(inW1), 'brief', paid)).toBe(true);
    expect(isGatePassed(fold(inW1), 'concept-and-budget', paid)).toBe(false);
    expect(isGatePassed(fold(inW2), 'concept-and-budget', paid)).toBe(true);
    expect(isGatePassed(fold(inW2), 'storyboard', paid)).toBe(false);
  });

  it('passes the auto gates of the stages a run skips', () => {
    const quick = fold([started('autopilot'), ev('stage.enter', { stage: 'W3' })]);

    expect(isGatePassed(quick, 'concept-and-budget', paid)).toBe(true);
    expect(isGatePassed(quick, 'storyboard', paid)).toBe(true);
    expect(isGatePassed(quick, 'pilot-take', paid)).toBe(false);
  });

  it('does not pass an ask gate on stage progress alone', () => {
    const state = fold([started('checkpoints'), ev('stage.enter', { stage: 'W3' })]);

    expect(isGatePassed(state, 'concept-and-budget', paid)).toBe(false);
    expect(isGatePassed(state, 'storyboard', paid)).toBe(false);
    expect(isGatePassed(state, 'storyboard', free)).toBe(true);
  });
});
