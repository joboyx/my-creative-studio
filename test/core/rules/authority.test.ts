import { describe, expect, it } from 'vitest';
import { fold } from '../../../src/core/index.js';
import { checkAuthority, isGatePassed } from '../../../src/core/rules/index.js';
import { approvedRun, ev } from '../builders.js';

const start = (by: 'agent' | 'user') =>
  ev('run.start', { title: 'T', size: 'standard', budget_usd: 20, gates: 'checkpoints' }, { by });

describe('agent-authored changes of who decides or how much may be spent', () => {
  it('give an agent run start the strictest preset and no budget', () => {
    const state = fold([
      ev('run.start', { title: 'T', size: 'standard', budget_usd: 900, gates: 'autopilot' }),
    ]);

    expect(state).toMatchObject({ title: 'T', budgetUsd: 0, gates: { preset: 'steer' } });
  });

  it('ignore an agent gate setting and budget, and keep the user ones', () => {
    const state = fold([
      start('user'),
      ev('gates.set', { preset: 'autopilot' }),
      ev('gates.set', { gate: 'concept-and-budget', mode: 'auto' }),
      ev('budget.set', { usd: 500 }),
      ev('gates.set', { gate: 'final', mode: 'auto' }, { by: 'user' }),
      ev('budget.set', { usd: 30 }, { by: 'user' }),
    ]);

    expect(state).toMatchObject({
      budgetUsd: 30,
      gates: { preset: 'checkpoints', modes: { final: 'auto' } },
    });
  });

  it('keep an asking gate open after an agent answer', () => {
    const state = fold([
      start('user'),
      ev('gate.open', { gate: 'concept-and-budget', title: 'Approve $20?', options: ['approve'] }),
      ev('gate.resolve', { gate: 'concept-and-budget', answer: 'approve' }),
    ]);

    expect(state.openGates.map((open) => open.gate)).toEqual(['concept-and-budget']);
    expect(state.resolvedGates).toEqual([]);
    expect(isGatePassed(state, 'concept-and-budget')).toBe(false);
  });

  it('count an agent answer at an auto gate', () => {
    const state = fold([
      start('user'),
      ev('gate.open', { gate: 'brief', title: 'Brief?', options: ['approve'] }),
      ev('gate.resolve', { gate: 'brief', answer: 'approve' }),
    ]);

    expect(isGatePassed(state, 'brief')).toBe(true);
  });

  it('keep a pause by the user or the studio until the user resumes', () => {
    for (const pausedBy of ['user', 'studio'] as const) {
      const pause = ev('run.pause', {}, { by: pausedBy });
      const agentTries = fold([...approvedRun(), pause, ev('run.pause', {}), ev('run.resume', {})]);
      const userResumes = fold([...approvedRun(), pause, ev('run.resume', {}, { by: 'user' })]);

      expect(agentTries).toMatchObject({ paused: true, pausedBy });
      expect(userResumes).toMatchObject({ paused: false, pausedBy: null });
    }
  });

  it('let the pause of the user take over from the one of the studio, since it holds more', () => {
    const studio = [...approvedRun(), ev('run.pause', {}, { by: 'studio' })];
    const user = ev('run.pause', {}, { by: 'user' });

    expect(fold([...studio, user])).toMatchObject({ paused: true, pausedBy: 'user' });
    expect(fold([...studio, user, ev('run.pause', {}, { by: 'studio' })]).pausedBy).toBe('user');
  });

  it('let the agent resume its own pause', () => {
    const state = fold([...approvedRun(), ev('run.pause', {}), ev('run.resume', {})]);

    expect(state.paused).toBe(false);
  });
});

describe('checkAuthority', () => {
  it('refuses the agent with needs_user and the step that unblocks it', () => {
    const state = fold([start('user')]);

    expect(
      checkAuthority(state, { run: 'r1', by: 'agent', type: 'budget.set', data: { usd: 5 } }),
    ).toEqual({
      ok: false,
      code: 'needs_user',
      message:
        "Only the user changes the budget: ask the user, then run it again with --by user and the user's own answer: mycs budget set <usd> --by user.",
    });
    expect(
      checkAuthority(state, { run: 'r1', by: 'user', type: 'budget.set', data: { usd: 5 } }),
    ).toEqual({ ok: true });
  });
});

describe('lessons', () => {
  const lesson = (layer: 'project' | 'home') => ({
    lesson: 'ls_0a1b2c3d',
    note: 'gotchas/clips',
    layer,
    text: 'Open on the strongest line of the talk',
    from: { kind: 'agent' as const },
  });

  it('let the agent write a project lesson, and only the user a home lesson or a promote', () => {
    const state = fold([start('user')]);
    const promote = { lesson: 'ls_0a1b2c3d', note: 'gotchas/clips', to: 'home' as const };

    expect([
      checkAuthority(state, { run: 'r1', by: 'agent', type: 'lesson.add', data: lesson('project') })
        .ok,
      checkAuthority(state, { run: 'r1', by: 'agent', type: 'lesson.add', data: lesson('home') })
        .ok,
      checkAuthority(state, { run: 'r1', by: 'user', type: 'lesson.add', data: lesson('home') }).ok,
      checkAuthority(state, { run: 'r1', by: 'agent', type: 'lesson.promote', data: promote }).ok,
      checkAuthority(state, { run: 'r1', by: 'user', type: 'lesson.promote', data: promote }).ok,
    ]).toEqual([true, false, true, false, true]);
  });
});
