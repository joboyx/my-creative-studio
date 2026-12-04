import { renameSync } from 'node:fs';

/**
 * How long `replaceFile` tries again while Windows refuses the rename, in milliseconds.
 */
export const REPLACE_RETRY_MS = 3000;

const sleepCell = new Int32Array(new SharedArrayBuffer(4));

/**
 * Blocks the thread for `ms` milliseconds. For short waits in sync code only.
 */
export function sleepSync(ms: number): void {
  Atomics.wait(sleepCell, 0, 0, ms);
}

/**
 * Whether an error is Windows refusing a file operation because another process still has the
 * file open (a reader, a viewer, a virus scanner) or its delete is still pending: EPERM, EACCES or
 * EBUSY on win32. Such an error clears when that process closes the file. On macOS and Linux
 * these codes are real errors, so this is false there.
 */
export function isWindowsBusy(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return (
    process.platform === 'win32' && (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY')
  );
}

/**
 * Renames `temp` over `target`, the last step of a write that readers must never see half done.
 * On Windows a rename over a file that another process has open fails until that process closes
 * it, so a refusal (`isWindowsBusy`) is tried again for up to `REPLACE_RETRY_MS`, then thrown.
 * Every other error, and any error on macOS and Linux, is thrown at once.
 */
export function replaceFile(temp: string, target: string): void {
  const deadline = Date.now() + REPLACE_RETRY_MS;
  for (let wait = 5; ; wait = Math.min(wait * 2, 100)) {
    try {
      renameSync(temp, target);
      return;
    } catch (error) {
      if (!isWindowsBusy(error) || Date.now() >= deadline) throw error;
      sleepSync(wait);
    }
  }
}
