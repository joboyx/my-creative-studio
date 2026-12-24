import { createHash } from 'node:crypto';
import { hostname } from 'node:os';
import type { ProcessOwner } from './schema/event.js';

/**
 * The owner tag of this process: its pid and a short hash of the machine name (the name itself
 * stays out of the log, which can be shared).
 */
export function processOwner(): ProcessOwner {
  return { pid: process.pid, host: hostHash() };
}

/**
 * Tells whether the process of an owner tag is known to have ended: it ran on this machine and
 * runs no more. A process of another machine cannot be asked, so it has not ended.
 */
export function ownerEnded(owner: ProcessOwner): boolean {
  return owner.host === hostHash() && !isRunning(owner.pid);
}

function hostHash(): string {
  return createHash('sha256').update(hostname()).digest('hex').slice(0, 12);
}

// True when a process with this id runs (a signal-0 probe sends nothing).
function isRunning(pid: number): boolean {
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process runs under another user.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}
