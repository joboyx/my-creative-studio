import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { EVENTS_FILE, readEvents } from '../log.js';

/**
 * A followed share gets at most one push per this many milliseconds, unless an event cannot wait.
 */
export const PUSH_INTERVAL_MS = 30_000;

/**
 * How often a follower looks at the event log, in milliseconds.
 */
export const FOLLOW_POLL_MS = 1000;

/**
 * The events a follower pushes at once, past the interval: a gate opens or is answered, a new
 * version, a stage ends (the next one starts), the run stops or ends.
 */
export const URGENT_TYPES: ReadonlySet<string> = new Set([
  'gate.open',
  'gate.resolve',
  'version.add',
  'stage.enter',
  'run.stop',
  'run.end',
]);

/**
 * The milliseconds until the next push of a change: none for an urgent change or a share never
 * pushed, else what is left of the interval since the last push.
 */
export function pushDelay(
  lastPushAt: number | null,
  urgent: boolean,
  now: number,
  intervalMs = PUSH_INTERVAL_MS,
): number {
  if (lastPushAt === null || urgent) return 0;
  return Math.max(0, lastPushAt + intervalMs - now);
}

/**
 * What one push of a follower gave: `done` (pushed, unchanged or refused, which the push step
 * reports itself) or `retry` (it failed and the same change is tried again after the interval).
 */
export type FollowPush = 'done' | 'retry';

/**
 * What `followRun` needs.
 */
export interface FollowOptions {
  /**
   * The project folder.
   */
  projectDir: string;
  /**
   * The run followed.
   */
  run: string;
  /**
   * Pushes the run as it is now.
   */
  push: () => Promise<FollowPush>;
  /**
   * Tells whether the share is paused now; a paused share keeps its change for later.
   */
  paused?: () => boolean;
  /**
   * When the last push was, in ms since the epoch (the caller's first push), or null.
   */
  lastPushAt: number | null;
  /**
   * Stops the follower.
   */
  signal: AbortSignal;
  /**
   * The push interval (default `PUSH_INTERVAL_MS`).
   */
  intervalMs?: number;
  /**
   * How often to look at the log (default `FOLLOW_POLL_MS`).
   */
  pollMs?: number;
}

/**
 * Follows a run's events and pushes each change: at once for an urgent event, else at most once
 * per interval. Resolves when the signal aborts, or after the push that follows the run's end.
 */
export function followRun(options: FollowOptions): Promise<void> {
  const file = join(options.projectDir, EVENTS_FILE);
  const interval = options.intervalMs ?? PUSH_INTERVAL_MS;
  const size = () => (existsSync(file) ? statSync(file).size : 0);
  const ofRun = () => readEvents(options.projectDir).filter((event) => event.run === options.run);
  let seenSize = size();
  let seen = ofRun().length;
  let lastPushAt = options.lastPushAt;
  let pending = false;
  let urgent = false;
  let ended = false;
  let busy = false;

  return new Promise((resolve) => {
    const stop = () => {
      clearInterval(timer);
      resolve();
    };
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        if (size() !== seenSize) {
          seenSize = size();
          const events = ofRun();
          const added = events.slice(seen);
          seen = events.length;
          if (added.length > 0) {
            pending = true;
            urgent ||= added.some((event) => URGENT_TYPES.has(event.type));
            // A note of the user can open the run again before the last push went out.
            const turn = added.findLast(({ type }) => type === 'run.end' || type === 'run.reopen');
            if (turn !== undefined) ended = turn.type === 'run.end';
          }
        }
        if (!pending || options.paused?.() === true) return;
        if (pushDelay(lastPushAt, urgent, Date.now(), interval) > 0) return;
        pending = false;
        urgent = false;
        const result = await options.push();
        lastPushAt = Date.now();
        if (result === 'retry') pending = true;
        else if (ended) stop();
      } finally {
        busy = false;
      }
    };
    const timer = setInterval(() => void tick(), options.pollMs ?? FOLLOW_POLL_MS);
    if (options.signal.aborted) stop();
    options.signal.addEventListener('abort', stop, { once: true });
  });
}
