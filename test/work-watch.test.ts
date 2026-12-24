import { spawnSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type WriterContext, processOwner } from '../src/core/index.js';
import { closeDeadWork } from '../src/core/work.js';
import type { LogTail } from '../src/server/tail.js';
import { WORK_CHECK_MS, watchWork } from '../src/server/work-watch.js';
import { ev } from './core/builders.js';

/*
 * The watch of the page server when the write of a `work.end` fails. A full disk cannot be made
 * in a test, so the write itself is the stand-in; `test/server.test.ts` runs the real one.
 */
vi.mock('../src/core/work.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/core/work.js')>()),
  closeDeadWork: vi.fn(),
}));

const write = vi.mocked(closeDeadWork);
let stop: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  const { pid } = spawnSync(process.execPath, ['-e', '0']);
  const start = ev('work.start', { work: 'wk_dead', owner: { ...processOwner(), pid } });
  const backlog = [{ kind: 'event', index: 0, text: JSON.stringify(start) }];
  const tail = { subscribe: () => ({ backlog, unsubscribe: () => {} }) } as unknown as LogTail;
  stop = watchWork({} as WriterContext, tail);
});

afterEach(() => {
  stop();
  vi.useRealTimers();
  write.mockReset();
});

const failWith = (code: string) =>
  write.mockImplementation(() => {
    throw Object.assign(new Error(`${code}: write`), { code });
  });

describe('the watch of dead work', () => {
  it.each(['ENOSPC', 'EDQUOT', 'EACCES', 'EPERM', 'EROFS', 'EBUSY'])(
    'goes on after a write that fails with %s, and tries again at the next check',
    (code) => {
      failWith(code);

      vi.advanceTimersByTime(WORK_CHECK_MS);
      expect(write).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(WORK_CHECK_MS);
      expect(write).toHaveBeenCalledTimes(2);
    },
  );

  it('throws every other error', () => {
    failWith('EISDIR');

    expect(() => vi.advanceTimersByTime(WORK_CHECK_MS)).toThrow('EISDIR');
  });
});
