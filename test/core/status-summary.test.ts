import { describe, expect, it } from 'vitest';
import { fold } from '../../src/core/index.js';
import { statusLines, summarize } from '../../src/core/status-summary.js';
import { approvedRun, ev, sampleRun } from './builders.js';

describe('summarize', () => {
  it('answers what waits and what the sample run spent', () => {
    const summary = summarize(fold(sampleRun()));

    expect(summary).toMatchObject({
      run: 'r1',
      title: 'Launch cut',
      size: 'standard',
      stage: 'W3',
      paused: false,
      stopped: false,
      ended: false,
      waiting: [{ gate: 'pilot-take', title: 'Pilot take for shot 2 is ready' }],
      spend: { settled: 4.8, reserved: 1.2, budget: 20, left: 14, over_by: 0 },
      stop: null,
      delivery_blockers: [],
      counts: { events: 24, assets: 1, checks: { pass: 1, fail: 0, not_run: 0 } },
    });
    expect('last' in summary ? summary.last.map((item) => item.text) : undefined).toEqual([
      'Spent $3.60',
      'Asset as_pilot added to shot2',
      'Check duration: pass (seconds 5, threshold 5)',
      'Waiting at pilot-take: Pilot take for shot 2 is ready',
      'Reserved $1.20 for example',
    ]);
  });

  it('shows a paused run over its budget with the stop and the failed check', () => {
    const state = fold([
      ...approvedRun({ budgetUsd: 10 }),
      ev('spend.reserve', { call: 'c1', provider: 'example', usd: 6 }),
      ev('spend.settle', { call: 'c1', usd: 8 }),
      ev('spend.reserve', { call: 'c2', provider: 'example', usd: 2.5 }),
      ev('asset.add', { asset: 'as_1', slot: 'shot1' }, { by: 'studio' }),
      ev(
        'check',
        { id: 'ck_1', asset: 'as_1', kind: 'measured', name: 'duration', verdict: 'fail' },
        { by: 'studio' },
      ),
      ev('run.pause', { reason: 'Over budget' }, { by: 'user' }),
    ]);

    const summary = summarize(state);
    expect(summary).toMatchObject({
      paused: true,
      waiting: [],
      spend: { settled: 8, reserved: 2.5, budget: 10, left: 0, over_by: 0.5 },
      stop: { code: 'over_budget', message: 'Spend is $10.50, over the $10.00 budget.' },
      delivery_blockers: [{ id: 'ck_1', name: 'duration', verdict: 'fail', asset: 'as_1' }],
      counts: { checks: { pass: 0, fail: 1, not_run: 0 } },
    });
    if (summary.run === null) throw new Error('expected a run');
    expect(statusLines(summary)).toContain(
      'Spend: $8.00 settled, $2.50 reserved, $0.00 left of $10.00, over by $0.50',
    );
  });

  it('returns only a null run before any event', () => {
    expect(summarize(fold([]))).toEqual({ run: null });
  });
});

describe('statusLines', () => {
  it('puts the waiting gate first and stays within 12 lines', () => {
    const summary = summarize(fold(sampleRun()));
    if (summary.run === null) throw new Error('expected a run');

    const lines = statusLines(summary);

    expect(lines[0]).toMatch(/^Waiting: pilot-take: Pilot take for shot 2 is ready \(since /);
    expect(lines).toContain('Spend: $4.80 settled, $1.20 reserved, $14.00 left of $20.00');
    expect(lines.length).toBeLessThanOrEqual(12);
  });
});
