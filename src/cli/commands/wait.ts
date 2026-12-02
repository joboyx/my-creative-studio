import { watch } from 'node:fs';
import { join } from 'node:path';
import type { Command } from 'commander';
import { readEvents } from '../../core/log.js';
import { STUDIO_DIR } from '../../core/project-folder.js';
import { fold } from '../../core/projection.js';
import type { StudioEvent } from '../../core/schema/event.js';
import { type RunContext, runContext } from '../context.js';
import { example } from '../help.js';
import { parsePositive, printJson } from '../output.js';

/**
 * The default wait in seconds: under the command time limit of common agent tools.
 */
export const DEFAULT_WAIT_S = 50;

const POLL_MS = 1000;

type WaitResult = Record<string, unknown> & { status: string };

function lastReason(events: readonly StudioEvent[], run: string, type: string): string | undefined {
  const event = events.findLast((e) => e.run === run && e.type === type);
  return (event?.data as { reason?: string } | undefined)?.reason;
}

/*
 * The result when the wait can end now, else null. A stopped or paused run ends the wait at once;
 * else the wait ends when no gate is open.
 */
function settled(context: RunContext): WaitResult | null {
  const events = readEvents(context.projectDir);
  const state = fold(events, context.run);
  if (state.stopped) {
    return { status: 'stopped', reason: lastReason(events, context.run, 'run.stop') ?? null };
  }
  if (state.paused) {
    return { status: 'paused', reason: lastReason(events, context.run, 'run.pause') ?? null };
  }
  if (state.openGates.length > 0) return null;
  const latest = state.resolvedGates.at(-1);
  if (latest === undefined) {
    return { status: 'idle', hint: 'no gate is open; open one with mycs gate open' };
  }
  return {
    status: 'resolved',
    gate: latest.gate,
    answer: latest.answer,
    note: latest.note ?? null,
  };
}

function stillWaiting(context: RunContext): WaitResult {
  const open = fold(readEvents(context.projectDir), context.run).openGates[0];
  return { status: 'waiting', gate: open?.gate ?? null, title: open?.title ?? null };
}

function waitUntilSettled(context: RunContext, timeoutS: number): Promise<WaitResult> {
  const now = settled(context);
  if (now !== null) return Promise.resolve(now);
  return new Promise((resolve, reject) => {
    // fs.watch gives a fast answer; the poll covers file systems where it misses events.
    const watcher = watch(join(context.projectDir, STUDIO_DIR), check);
    const poll = setInterval(check, POLL_MS);
    const timer = setTimeout(() => guarded(() => stillWaiting(context)), timeoutS * 1000);
    watcher.on('error', fail);
    function check() {
      guarded(() => settled(context));
    }
    // A callback error (a bad log line) ends the wait and goes to the caller, not to the loop.
    function guarded(read: () => WaitResult | null) {
      let result: WaitResult | null;
      try {
        result = read();
      } catch (error) {
        fail(error);
        return;
      }
      if (result === null) return;
      cleanup();
      resolve(result);
    }
    function fail(error: unknown) {
      cleanup();
      reject(error);
    }
    function cleanup() {
      watcher.close();
      clearInterval(poll);
      clearTimeout(timer);
    }
  });
}

/**
 * Registers `mycs wait`: waits until no gate is open, the run pauses or stops, or the timeout.
 */
export function register(program: Command): void {
  const command = program
    .command('wait')
    .description('Wait for the answer at the open gate; call again on "waiting"')
    .option(
      '--timeout <seconds>',
      `the longest wait; then it prints {"status":"waiting"} (default ${DEFAULT_WAIT_S})`,
      parsePositive,
    )
    .action(async (options: { timeout?: number }, self: Command) => {
      const context = runContext(self);
      printJson(await waitUntilSettled(context, options.timeout ?? DEFAULT_WAIT_S));
    });
  example(command, 'mycs wait --timeout 50');
}
