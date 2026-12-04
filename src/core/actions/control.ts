import { withLogLock } from '../log-lock.js';
import { readEvents } from '../log.js';
import { fold } from '../projection.js';
import { checkDelivery, checkFinalGate, checkReview } from '../rules/delivery.js';
import { checkEventHold } from '../rules/gate-hold.js';
import { checkStoppedRun } from '../rules/stops.js';
import type { Author } from '../schema/event.js';
import { writeWrapFiles } from '../wrap-files.js';
import { type WriteResult, type WriterContext, refused, writeEvent } from '../writer.js';

/**
 * The run controls: pause, resume, stop and end.
 */
export const RUN_ACTIONS = ['pause', 'resume', 'stop', 'end'] as const;

/**
 * One run control.
 */
export type RunAction = (typeof RUN_ACTIONS)[number];

/**
 * A run control request.
 */
export interface RunControl {
  /**
   * The run id.
   */
  run: string;
  /**
   * What to do with the run.
   */
  action: RunAction;
  /**
   * Who acts.
   */
  by: Author;
  /**
   * Why, shown in the feed; used by `pause` and `stop` only.
   */
  reason?: string;
}

/**
 * Pauses, resumes, stops or ends a run. `resume` of a pause the user or the studio made is
 * refused with `needs_user` for the agent. A stop writes the run's wrap report, since a stopped
 * run never ends. `end` is refused, also for the user, with `run_stopped` on a stopped run (see
 * `checkStoppedRun`), with `gate_open`
 * while a gate waits for the user (see `checkEventHold`), with `review_missing` on a standard or
 * full run with no `reviewed` check (see `checkReview`), with `delivery_blocked` while a check
 * blocks delivery (see `checkDelivery`), and with `final_missing` while the final gate asks and
 * the user has not passed it (see `checkFinalGate`); its checks and write are one step under the
 * log lock. After `run.end` it writes the run's wrap report (`writeWrapFiles`).
 */
export function controlRun(
  context: WriterContext,
  input: RunControl,
): WriteResult<'run.pause' | 'run.resume' | 'run.stop' | 'run.end'> {
  const { run, by } = input;
  const reason = input.reason === undefined ? {} : { reason: input.reason };
  switch (input.action) {
    case 'pause':
      return writeEvent(context, { run, by, type: 'run.pause', data: reason });
    case 'stop': {
      const stopped = writeEvent(context, { run, by, type: 'run.stop', data: reason });
      // A stopped run never ends (see checkStoppedRun), so its wrap report is written now.
      if ('ok' in stopped) writeWrapFiles(context.projectDir, run);
      return stopped;
    }
    case 'resume':
      return writeEvent(context, { run, by, type: 'run.resume', data: {} });
    case 'end':
      return withLogLock(context.projectDir, () => {
        const state = fold(readEvents(context.projectDir), run);
        // A stop is named first: no answer or fix lets a stopped run end.
        const stopped = checkStoppedRun(state, { run, by, type: 'run.end', data: {} });
        if (!stopped.ok) return refused(stopped.code, stopped.message);
        // A waiting gate comes next: the user's answer comes before any other step.
        const hold = checkEventHold(state, { run, by, type: 'run.end', data: {} });
        if (!hold.ok) return refused(hold.code, hold.message);
        const review = checkReview(state, 'end');
        if (!review.ok) return refused(review.code, review.message);
        const decision = checkDelivery(state);
        if (!decision.ok) return refused(decision.code, decision.message);
        const final = checkFinalGate(state, 'end');
        if (!final.ok) return refused(final.code, final.message);
        const ended = writeEvent(context, { run, by, type: 'run.end', data: {} });
        // The wrap report (W7) of the run, as files in the project: wrap/<run>.md and .json.
        if ('ok' in ended) writeWrapFiles(context.projectDir, run);
        return ended;
      });
  }
}
