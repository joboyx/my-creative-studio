import { spawn } from 'node:child_process';
import { constants } from 'node:os';
import { killTree } from '../core/process-tree.js';

/**
 * A child process that a tool started, with stdout and stderr as pipes.
 */
export type ToolChild = ReturnType<typeof startChild>;

/*
 * The children that run now. While there is one, a signal that stops mycs (Ctrl-C, a parent's
 * kill or timeout, a closed terminal) stops them too, and so does any exit of mycs.
 */
const running = new Set<ToolChild>();
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

function stopAll(): void {
  for (const child of running) killTree(child);
  running.clear();
}

function onSignal(signal: NodeJS.Signals): void {
  stopAll();
  // The exit code of a process that a signal stopped, as a shell reports it.
  process.exit(128 + (constants.signals[signal] ?? 0));
}

function startChild(command: string, args: readonly string[]) {
  return spawn(command, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    // On POSIX the child leads its own process group, so stopping it also stops what it started
    // (uv starts Python).
    detached: process.platform !== 'win32',
    windowsHide: true,
  });
}

/**
 * Starts a tool's child process (ffmpeg, uv) from PATH with no shell. When mycs exits or is
 * stopped by SIGINT, SIGTERM or SIGHUP while the child runs, the child and every process it
 * started are stopped too (exit code 128 + the signal number), so no helper keeps running on its
 * own. A SIGKILL of mycs cannot be caught, so it leaves the child running.
 */
export function spawnTool(command: string, args: readonly string[]): ToolChild {
  /*
   * The handlers go on before the spawn: the child runs as soon as spawn returns, in a process
   * group of its own that a Ctrl-C of the terminal does not reach. A signal that came between the
   * spawn and the handlers would stop mycs with the default action and leave the child running.
   */
  if (running.size === 0) {
    for (const signal of SIGNALS) process.on(signal, onSignal);
    process.on('exit', stopAll);
  }
  const child = startChild(command, args);
  running.add(child);
  const done = () => {
    running.delete(child);
    if (running.size === 0) {
      for (const signal of SIGNALS) process.off(signal, onSignal);
      process.off('exit', stopAll);
    }
  };
  child.on('exit', done);
  child.on('error', done);
  return child;
}
