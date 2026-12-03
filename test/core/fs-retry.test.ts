import * as fs from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { replaceFile } from '../../src/core/fs-retry.js';
import { makeTempDir, removeTempDir } from '../temp-dir.js';

/*
 * A rename over the target answers as Windows does while a reader still has the target open: it
 * fails with EPERM a few times, then works. The real file system does the rest.
 */
let refusals = 0;

vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>();
  return {
    ...real,
    renameSync: (...args: Parameters<typeof real.renameSync>) => {
      if (refusals > 0) {
        refusals -= 1;
        throw Object.assign(
          new Error(`EPERM: operation not permitted, rename '${String(args[0])}'`),
          {
            code: 'EPERM',
          },
        );
      }
      real.renameSync(...args);
    },
  };
});

const platform = process.platform;
let dir: string;

function onPlatform(value: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value, configurable: true });
}

beforeEach(() => {
  dir = makeTempDir('mycs-fs-retry-');
  refusals = 0;
  fs.writeFileSync(join(dir, 'run.json'), 'old');
  fs.writeFileSync(join(dir, 'run.json.part'), 'new');
});

afterEach(() => {
  onPlatform(platform);
  removeTempDir(dir);
});

describe('replaceFile', () => {
  it('on Windows: waits until no reader holds the target, then replaces it', () => {
    onPlatform('win32');
    refusals = 3;

    replaceFile(join(dir, 'run.json.part'), join(dir, 'run.json'));

    expect(refusals).toBe(0);
    expect(fs.readFileSync(join(dir, 'run.json'), 'utf8')).toBe('new');
    expect(fs.existsSync(join(dir, 'run.json.part'))).toBe(false);
  });

  it('on POSIX: an EPERM is a real error and is thrown at once', () => {
    onPlatform('darwin');
    refusals = 1;

    expect(() => replaceFile(join(dir, 'run.json.part'), join(dir, 'run.json'))).toThrow(/EPERM/);
    expect(fs.readFileSync(join(dir, 'run.json'), 'utf8')).toBe('old');
  });
});
