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

/**
 * Removes a temp folder and all its content. Windows refuses to remove a folder that is the
 * working folder of a running process (EBUSY), and a detached hook runner can still be ending
 * when a test finishes, so the remove tries again for about 5 s before it fails.
 */
export function removeTempDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
