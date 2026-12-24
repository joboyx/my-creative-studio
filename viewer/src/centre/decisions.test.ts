import { describe, expect, it } from 'vitest';
import { type CheckResult, fold } from '../../../src/core/pure.js';
import { LogBuilder } from '../model/run-fixture.js';
import {
  approvalChanges,
  blockerText,
  deliverableCards,
  gateSubject,
  rowChanges,
} from './decisions.js';

const row = (id: string, in_s: number, out_s: number, more: Record<string, unknown> = {}) => ({
  id,
  title: `Clip ${id}`,
  in_s,
  out_s,
  hook: `Hook ${id}`,
  why: `Why ${id}`,
  ...more,
});

const START = {
  title: 'Clips',
  size: 'standard',
  budget_usd: 0,
  gates: 'checkpoints',
} as const;

const PLAN = { rows: [row('c1', 10, 30), row('c2', 60, 90)] };
const RECUT = { rows: [row('c1', 10, 30), row('c2', 64, 90)] };

/*
 * A run that writes the plan and a caption card at W2, the user approves the storyboard gate,
 * then the run goes on to W3. `after` adds events after the approval.
 */
function approved(after: (log: LogBuilder) => LogBuilder = (log) => log) {
  const log = new LogBuilder()
    .add('run.start', 'user', { ...START })
    .add('stage.enter', 'agent', { stage: 'W2' })
    .add('doc.put', 'agent', { block: 'storyboard', id: 'plan', title: 'Clips plan', body: PLAN })
    .add('doc.put', 'agent', { block: 'card', id: 'notes', body: 'Two lines' })
    .add('gate.open', 'agent', { gate: 'storyboard', title: 'Cut these?', options: [] })
    .add('gate.resolve', 'user', { gate: 'storyboard', answer: 'approve' })
    .add('stage.enter', 'agent', { stage: 'W3' });
  return after(log).events;
}

describe('approval changes', () => {
  it('finds a block the agent wrote again with a new body after the user approved it', () => {
    const events = approved((log) =>
      log
        .add('doc.put', 'agent', {
          block: 'storyboard',
          id: 'plan',
          title: 'Clips plan',
          body: RECUT,
        })
        .add('say', 'agent', { text: 'c2 now starts at 64 s' }),
    );
    expect(approvalChanges(events)).toEqual([
      {
        gate: 'storyboard',
        stage: 'W2',
        at: events[5]!.at,
        blocks: [
          {
            id: 'plan',
            block: 'storyboard',
            title: 'Clips plan',
            before: PLAN,
            after: RECUT,
            at: events[7]!.at,
          },
        ],
      },
    ]);
  });

  it('finds nothing when nothing changed, or the block was written again with the same body', () => {
    expect(approvalChanges(approved())).toEqual([]);
    const same = approved((log) =>
      log.add('doc.put', 'agent', { block: 'storyboard', id: 'plan', body: PLAN }),
    );
    expect(approvalChanges(same)).toEqual([]);
  });

  it('counts a change as approved once the user answers the gate again', () => {
    const events = approved((log) =>
      log
        .add('doc.put', 'agent', { block: 'storyboard', id: 'plan', body: RECUT })
        .add('gate.open', 'agent', { gate: 'storyboard', title: 'Cut these now?', options: [] })
        .add('gate.resolve', 'user', { gate: 'storyboard', answer: 'approve' }),
    );
    expect(approvalChanges(events)).toEqual([]);
  });

  it('ignores blocks the gate did not decide on, and answers that do not pass', () => {
    // A block first written after the answer was never approved.
    const later = approved((log) =>
      log
        .add('doc.put', 'agent', { block: 'card', id: 'later', body: 'one' })
        .add('doc.put', 'agent', { block: 'card', id: 'later', body: 'two' }),
    );
    expect(approvalChanges(later)).toEqual([]);
    // Notes hold the gate: the user approved nothing.
    const notes = new LogBuilder()
      .add('stage.enter', 'agent', { stage: 'W2' })
      .add('doc.put', 'agent', { block: 'storyboard', id: 'plan', body: PLAN })
      .add('gate.open', 'agent', { gate: 'storyboard', title: 'Cut these?', options: [] })
      .add('gate.resolve', 'user', { gate: 'storyboard', answer: 'notes', note: 'Shorter' })
      .add('doc.put', 'agent', { block: 'storyboard', id: 'plan', body: RECUT }).events;
    expect(approvalChanges(notes)).toEqual([]);
  });

  it('lists the changed blocks of one answer in the order they were first written', () => {
    const events = approved((log) =>
      log
        .add('doc.put', 'agent', { block: 'card', id: 'notes', body: 'Three lines' })
        .add('doc.put', 'agent', { block: 'storyboard', id: 'plan', body: RECUT }),
    );
    // The title is the latest one, as the block header shows it: this plan version has none.
    expect(approvalChanges(events)[0]?.blocks.map((block) => block.title)).toEqual([
      'plan',
      'notes',
    ]);
  });
});

describe('plan row changes', () => {
  it('reads a row with no times, hook or why, and the file it belongs to', () => {
    const plan = (row: object) => ({
      rows: [{ id: 'dive', title: 'The dive', ...row }],
      deliverables: [{ id: 'teaser', title: 'The teaser', length_s: 6 }],
    });
    expect(rowChanges(plan({ in_s: 1, out_s: 3 }), plan({ deliverable: 'teaser' }))).toEqual([
      {
        id: 'dive',
        title: 'The dive',
        fields: [
          { field: 'time', before: expect.stringContaining('2.0 s'), after: 'no times' },
          { field: 'file', before: 'none', after: 'teaser' },
        ],
      },
    ]);
  });

  it('names the fields that changed in each row, before and after', () => {
    const after = { rows: [row('c1', 10, 30, { hook: 'A new hook' }), row('c2', 64, 90)] };
    expect(rowChanges(PLAN, after)).toEqual([
      {
        id: 'c1',
        title: 'Clip c1',
        fields: [{ field: 'hook', before: 'Hook c1', after: 'A new hook' }],
      },
      {
        id: 'c2',
        title: 'Clip c2',
        fields: [
          { field: 'time', before: '1:00.0–1:30.0 · 30.0 s', after: '1:04.0–1:30.0 · 26.0 s' },
        ],
      },
    ]);
  });

  it('shows added and removed rows by their time', () => {
    const after = { rows: [row('c1', 10, 30), row('c3', 100, 120)] };
    expect(rowChanges(PLAN, after)).toEqual([
      {
        id: 'c3',
        title: 'Clip c3',
        fields: [{ field: 'time', before: 'not in the plan', after: '1:40.0–2:00.0 · 20.0 s' }],
      },
      {
        id: 'c2',
        title: 'Clip c2',
        fields: [{ field: 'time', before: '1:00.0–1:30.0 · 30.0 s', after: 'not in the plan' }],
      },
    ]);
  });

  it('is null when a body is not a plan', () => {
    expect(rowChanges('Two lines', 'Three lines')).toBeNull();
  });
});

describe('what a gate decides', () => {
  it('maps each gate to its subject', () => {
    expect(gateSubject({ gate: 'final' })).toEqual({ kind: 'versions' });
    expect(gateSubject({ gate: 'version' })).toEqual({ kind: 'versions' });
    expect(gateSubject({ gate: 'pilot-take', asset: 'as_a' })).toEqual({
      kind: 'asset',
      asset: 'as_a',
    });
    expect(gateSubject({ gate: 'storyboard' })).toEqual({ kind: 'blocks', types: ['storyboard'] });
    expect(gateSubject({ gate: 'concept-and-budget' })).toEqual({
      kind: 'blocks',
      types: ['concepts'],
    });
    expect(gateSubject({ gate: 'pilot-take' })).toBeNull();
  });

  it('gives each deliverable its latest version with its length, checks and blockers', () => {
    const events = new LogBuilder()
      .add('run.start', 'user', { ...START })
      .add('stage.enter', 'agent', { stage: 'W3' })
      .add('asset.add', 'studio', { asset: 'as_a', slot: 'c1' })
      .add('asset.add', 'studio', { asset: 'as_b', slot: 'c1' })
      .add('version.add', 'studio', { deliverable: 'clip-1', version: 1, asset: 'as_a' })
      .add('version.add', 'studio', { deliverable: 'clip-1', version: 2, asset: 'as_b' })
      .add('check', 'studio', {
        id: 'ck_len',
        asset: 'as_b',
        kind: 'measured',
        name: 'duration',
        value: 24.25,
        verdict: 'pass',
      })
      .add('check', 'agent', {
        id: 'ck_rev',
        asset: 'as_b',
        kind: 'reviewed',
        name: 'reviewer',
        verdict: 'not_run',
      }).events;
    const [card] = deliverableCards(fold(events), []);
    expect(card).toMatchObject({
      deliverable: 'clip-1',
      version: 2,
      asset: 'as_b',
      durationS: 24.25,
    });
    expect(card?.blockers.map((check) => check.name)).toEqual(['reviewer']);
  });

  it('says in plain words why a check blocks and what unblocks it', () => {
    const check = (verdict: 'fail' | 'not_run', evidence?: string) =>
      ({
        id: 'ck',
        kind: 'looked',
        name: 'captions',
        verdict,
        evidence,
        at: '',
        index: 0,
      }) as CheckResult;
    expect(blockerText(check('fail', 'A line runs past the safe zone'))).toBe(
      'captions failed (A line runs past the safe zone): it needs a fix and a new version.',
    );
    expect(blockerText(check('not_run'))).toBe(
      'captions did not run: “Accept missing checks” ships it without this check.',
    );
  });
});
