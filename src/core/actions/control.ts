import { withLogLock } from '../log-lock.js';
import { readEvents } from '../log.js';
import { fold } from '../projection.js';
import { checkDelivery } from '../rules/delivery.js';
import type { Author } from '../schema/event.js';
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
 * refused with `needs_user` for the agent. `end` is refused with `delivery_blocked` while a check
 * blocks delivery (see `checkDelivery`); its check and write are one step under the log lock.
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
    case 'stop':
      return writeEvent(context, { run, by, type: 'run.stop', data: reason });
    case 'resume':
      return writeEvent(context, { run, by, type: 'run.resume', data: {} });
    case 'end':
      return withLogLock(context.projectDir, () => {
        const decision = checkDelivery(fold(readEvents(context.projectDir), run));
        if (!decision.ok) return refused(decision.code, decision.message);
        return writeEvent(context, { run, by, type: 'run.end', data: {} });
      });
  }
}
