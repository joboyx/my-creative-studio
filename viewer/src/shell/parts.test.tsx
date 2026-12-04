import { act } from 'react';
import { type Root, createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import type { CheckResult, CheckVerdict } from '../../../src/core/pure.js';
import { CheckSummary } from './parts.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];

// Every root unmounts after its test, so React schedules no work after the environment is gone.
afterEach(() => {
  act(() => {
    for (const root of roots.splice(0)) root.unmount();
  });
});

function render(node: React.ReactNode): HTMLElement {
  const host = document.createElement('div');
  const root = createRoot(host);
  roots.push(root);
  act(() => root.render(node));
  return host;
}

let next = 0;
const check = (name: string, verdict: CheckVerdict): CheckResult => {
  next += 1;
  return {
    id: `ck_${next}`,
    kind: 'measured',
    name,
    verdict,
    at: '2026-01-01T00:00:00.000Z',
    index: next,
  };
};

/*
 * The summary line of a CheckSummary, as a reader sees it.
 */
const summary = (checks: CheckResult[]) => {
  const page = render(<CheckSummary checks={checks} />);
  return {
    text: page.querySelector('summary')?.textContent,
    tone: page.querySelector('details')?.dataset['tone'],
  };
};

describe('the check summary of one asset', () => {
  it('says how many checks pass while all pass', () => {
    expect(summary([check('duration', 'pass'), check('captions', 'pass')])).toEqual({
      text: '2 checks pass',
      tone: 'ok',
    });
  });

  it('names a failed check and still counts the one that did not run', () => {
    const checks = [
      check('captions', 'fail'),
      check('reviewer', 'not_run'),
      ...['duration', 'loudness', 'size', 'decodes', 'safe zone'].map((name) =>
        check(name, 'pass'),
      ),
    ];

    expect(summary(checks)).toEqual({
      text: 'captions failed · 1 not run · +5 pass',
      tone: 'risk',
    });
  });

  it('counts several failed checks and names a lone check that did not run', () => {
    expect(summary([check('a', 'fail'), check('b', 'fail')]).text).toBe('2 failed');
    expect(summary([check('reviewer', 'not_run'), check('size', 'pass')])).toEqual({
      text: 'reviewer did not run · +1 pass',
      tone: 'warn',
    });
  });

  it('keeps every verdict one click away', () => {
    const page = render(<CheckSummary checks={[check('captions', 'fail')]} />);

    expect([...page.querySelectorAll('.cks .chip')].map((chip) => chip.textContent)).toEqual([
      'captions · fail',
    ]);
  });
});
