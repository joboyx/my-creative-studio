import * as fs from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOG_LOCK_FILE, withLogLock } from '../../src/core/log-lock.js';
import { makeTempDir, removeTempDir } from '../temp-dir.js';

/*
 * The lock file answers as Windows does while the last holder's remove is still pending: a create
 * of the same name fails with EPERM a few times, then works. The real file system does the rest.
 */
const refusals = { open: 0, rm: 0 };

// A full disk: the lock file is made, and the write into it fails. `fd` is the last lock opened.
const disk = { full: false, fd: -1 };

vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>();
  const refuse = (syscall: string, path: unknown) =>
    Object.assign(new Error(`EPERM: operation not permitted, ${syscall} '${String(path)}'`), {
      code: 'EPERM',
    });
  return {
    ...real,
    openSync: (...args: Parameters<typeof real.openSync>) => {
      if (String(args[0]).endsWith('log.lock') && refusals.open > 0) {
        refusals.open -= 1;
        throw refuse('open', args[0]);
      }
      const fd = real.openSync(...args);
      if (String(args[0]).endsWith('log.lock')) disk.fd = fd;
      return fd;
    },
    writeSync: (fd: number, text: string) => {
      if (disk.full && fd === disk.fd) {
        throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
      }
      return real.writeSync(fd, text);
    },
    rmSync: (...args: Parameters<typeof real.rmSync>) => {
      if (String(args[0]).endsWith('log.lock') && refusals.rm > 0) {
        refusals.rm -= 1;
        throw refuse('unlink', args[0]);
      }
      real.rmSync(...args);
    },
  };
});

const platform = process.platform;
let project: string;

function onPlatform(value: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value, configurable: true });
}

beforeEach(() => {
  project = makeTempDir('mycs-log-lock-');
  refusals.open = 0;
  refusals.rm = 0;
  disk.full = false;
});

afterEach(() => {
  onPlatform(platform);
  removeTempDir(project);
});

describe('withLogLock', () => {
  it('on Windows: waits out a lock file whose remove is still pending, then removes its own', () => {
    onPlatform('win32');
    refusals.open = 3;
    refusals.rm = 2;

    expect(withLogLock(project, () => 'ran')).toBe('ran');
    expect(refusals).toEqual({ open: 0, rm: 0 });
    expect(fs.existsSync(join(project, LOG_LOCK_FILE))).toBe(false);
  });

  it('on POSIX: an EPERM on the lock file is a real error and is thrown at once', () => {
    onPlatform('linux');
    refusals.open = 1;
    const fn = vi.fn();

    expect(() => withLogLock(project, fn)).toThrow(/EPERM/);
    expect(fn).not.toHaveBeenCalled();
  });

  it('on a full disk: throws the error, and leaves no open file and no lock behind', () => {
    disk.full = true;

    expect(() => withLogLock(project, () => 'ran')).toThrow(/ENOSPC/);
    expect(() => fs.fstatSync(disk.fd)).toThrow(/EBADF/);
    expect(fs.existsSync(join(project, LOG_LOCK_FILE))).toBe(false);

    disk.full = false;
    expect(withLogLock(project, () => 'ran')).toBe('ran');
  });
});
