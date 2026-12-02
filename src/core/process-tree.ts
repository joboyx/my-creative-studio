import { type ChildProcess, spawnSync } from 'node:child_process';

/**
 * Stops a child process and every process it started, at once (SIGKILL). On POSIX the child must
 * lead its own process group (spawned with `detached: true`); the whole group is stopped. On
 * Windows `taskkill /T` stops the process tree. A group that has already ended is left as it is.
 */
export function killTree(child: ChildProcess): void {
  if (child.pid === undefined) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch (error) {
    // ESRCH: the group ended between its last event and this call; there is nothing to stop.
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
}
