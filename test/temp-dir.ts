import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Makes an empty folder in the system temp folder and returns its real path (no symlinks, so
 * paths printed by the CLI compare equal).
 */
export function makeTempDir(prefix: string): string {
  return realpathSync(mkdtempSync(join(tmpdir(), prefix)));
}

const RETRY_CODES = new Set(['EBUSY', 'EPERM', 'ENOTEMPTY']);
const sleepCell = new Int32Array(new SharedArrayBuffer(4));

/**
 * Removes a temp folder and all its content. Windows refuses to remove a folder that is the
 * working folder of a running process, or a file another process still has open (EBUSY, EPERM),
 * and a hook command started in the background can still be ending when a test finishes, so the
 * remove tries again for about 10 s before it fails. `rmSync`'s own `maxRetries` does not cover
 * this: the sync remove retries only a folder that is not empty, not one that is busy.
 */
export function removeTempDir(dir: string): void {
  const deadline = Date.now() + 10_000;
  for (;;) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? '';
      if (!RETRY_CODES.has(code) || Date.now() >= deadline) throw error;
      Atomics.wait(sleepCell, 0, 0, 200);
    }
  }
}
