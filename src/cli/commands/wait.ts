import { watch } from 'node:fs';
import { join } from 'node:path';
import type { Command } from 'commander';
import { readEvents } from '../../core/log.js';
import { STUDIO_DIR } from '../../core/project-folder.js';
import { fold } from '../../core/projection.js';
import { allowedAnswers } from '../../core/rules/gates.js';
import type { RunState } from '../../core/run-state.js';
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

function read(context: RunContext): { events: StudioEvent[]; state: RunState } {
  const events = readEvents(context.projectDir);
  return { events, state: fold(events, context.run) };
}

function resolvedResult(state: RunState): WaitResult {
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

/*
 * The result when the wait can end now, else null. A stopped run ends the wait at once. A paused
 * run blocks until it resumes or a gate gets an answer, so the agent does not call wait in a
 * tight loop. Else the wait ends when no gate is open. `answersBefore` is the number of answers
 * when the wait started.
 */
function settled(context: RunContext, answersBefore: number): WaitResult | null {
  const { events, state } = read(context);
  if (state.stopped) {
    return { status: 'stopped', reason: lastReason(events, context.run, 'run.stop') ?? null };
  }
  if (state.paused) {
    return state.resolvedGates.length > answersBefore ? resolvedResult(state) : null;
  }
  if (state.openGates.length > 0) return null;
  return resolvedResult(state);
}

/*
 * The result at the timeout: still paused, or still waiting at the oldest open gate with the
 * answers it takes.
 */
function atTimeout(context: RunContext): WaitResult {
  const { events, state } = read(context);
  if (state.paused) {
    return { status: 'paused', reason: lastReason(events, context.run, 'run.pause') ?? null };
  }
  const open = state.openGates[0];
  return {
    status: 'waiting',
    gate: open?.gate ?? null,
    title: open?.title ?? null,
    options: open === undefined ? null : allowedAnswers(open),
  };
}

function waitUntilSettled(context: RunContext, timeoutS: number): Promise<WaitResult> {
  const answersBefore = read(context).state.resolvedGates.length;
  const settledNow = () => settled(context, answersBefore);
  const now = settledNow();
  if (now !== null) return Promise.resolve(now);
  return new Promise((resolve, reject) => {
    // fs.watch gives a fast answer; the poll covers file systems where it misses events.
    const watcher = watch(join(context.projectDir, STUDIO_DIR), check);
    const poll = setInterval(check, POLL_MS);
    const timer = setTimeout(() => guarded(() => atTimeout(context)), timeoutS * 1000);
    watcher.on('error', fail);
    function check() {
      guarded(settledNow);
    }
    // A callback error (a bad log line) ends the wait and goes to the caller, not to the loop.
    function guarded(next: () => WaitResult | null) {
      let result: WaitResult | null;
      try {
        result = next();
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
 * Registers `mycs wait`: waits until no gate is open, the run stops, or the timeout. A paused run
 * blocks until it resumes, a gate gets an answer, or the timeout.
 */
export function register(program: Command): void {
  const command = program
    .command('wait')
    .description('Wait for the answer at the open gate; call again on "waiting" or "paused"')
    .option(
      '--timeout <seconds>',
      `the longest wait; then it prints {"status":"waiting"} or {"status":"paused"} (default ${DEFAULT_WAIT_S})`,
      parsePositive,
    )
    .action(async (options: { timeout?: number }, self: Command) => {
      const context = runContext(self);
      printJson(await waitUntilSettled(context, options.timeout ?? DEFAULT_WAIT_S));
    });
  example(command, 'mycs wait --timeout 50');
}
