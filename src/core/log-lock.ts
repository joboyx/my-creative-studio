import { closeSync, mkdirSync, openSync, rmSync, statSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { STUDIO_DIR } from './project-folder.js';

/**
 * The lock file of a project's log, relative to the project folder.
 */
export const LOG_LOCK_FILE = join(STUDIO_DIR, 'log.lock');

/**
 * How long `withLogLock` tries to get the lock before it fails, in milliseconds.
 */
export const LOCK_TIMEOUT_MS = 5000;

/**
 * The age after which a lock counts as left by a crashed process and is taken over, in
 * milliseconds. Every locked section is a short read, check and append, far below this.
 */
export const STALE_LOCK_MS = 30_000;

/**
 * `withLogLock` could not get the lock in time: another process holds it.
 */
export class LogLockError extends Error {
  /**
   * The full path of the lock file.
   */
  readonly file: string;

  /**
   * Makes the error; the message names the lock file.
   */
  constructor(file: string) {
    super(`the log lock ${file} is held by another process`);
    this.name = 'LogLockError';
    this.file = file;
  }
}

const sleepCell = new Int32Array(new SharedArrayBuffer(4));

function sleep(ms: number): void {
  Atomics.wait(sleepCell, 0, 0, ms);
}

function isStale(file: string): boolean {
  try {
    return Date.now() - statSync(file).mtimeMs > STALE_LOCK_MS;
  } catch {
    // The holder removed the lock between our create and this check: try again.
    return false;
  }
}

// The lock files this process holds now, so a nested `withLogLock` on the same project runs at
// once instead of waiting for itself.
const held = new Set<string>();

/**
 * Runs `fn` while this process holds the project's log lock, and returns its result. Use it
 * around a read, check and append that must not interleave with another process (a spend
 * reservation against the budget, a new run id). `appendEvent` also takes it around the time
 * stamp and the append, so the log stays in time order across processes.
 *
 * The lock is the file `.my-creative-studio/log.lock`, created exclusively with the holder's pid
 * and time. A busy lock is retried every 20 to 50 ms for up to `LOCK_TIMEOUT_MS`, then a
 * LogLockError is thrown. A lock older than `STALE_LOCK_MS` was left by a crashed process and is
 * taken over. The lock is removed when `fn` returns or throws. A call inside `fn` for the same
 * project runs `fn` at once: the process already holds the lock.
 */
export function withLogLock<T>(projectDir: string, fn: () => T): T {
  const file = join(projectDir, LOG_LOCK_FILE);
  if (held.has(file)) return fn();
  mkdirSync(join(projectDir, STUDIO_DIR), { recursive: true });
  const deadline = Date.now() + LOCK_TIMEOUT_MS;
  let fd: number | undefined;
  while (fd === undefined) {
    try {
      fd = openSync(file, 'wx');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (isStale(file)) {
        rmSync(file, { force: true });
        continue;
      }
      if (Date.now() >= deadline) throw new LogLockError(file);
      sleep(20 + Math.random() * 30);
    }
  }
  held.add(file);
  try {
    writeSync(fd, `${JSON.stringify({ pid: process.pid, at: new Date().toISOString() })}\n`);
    closeSync(fd);
    return fn();
  } finally {
    held.delete(file);
    rmSync(file, { force: true });
  }
}
