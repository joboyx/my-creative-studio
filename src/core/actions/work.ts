import { InputError } from '../input-error.js';
import { withLogLock } from '../log-lock.js';
import { readEvents } from '../log.js';
import { fold } from '../projection.js';
import { type EventDataOf, isKnownEvent } from '../schema/event.js';
import { newWorkId } from '../schema/ids.js';
import { type WriteResult, type WriterContext, refused, writeEvent } from '../writer.js';

/**
 * Starts a piece of work that the agent does by hand. It has no owner: no process holds it, so
 * it stays open until `endHandWork` or the end of the run. Refused with `run_stopped` on a
 * stopped run (see `checkStoppedRun`) and with `run_closed` on an ended one.
 */
export function startHandWork(
  context: WriterContext,
  input: { run: string; title: string; part?: string },
): WriteResult<'work.start'> {
  const { run, title, part } = input;
  return withLogLock(context.projectDir, () => {
    if (fold(readEvents(context.projectDir), run).ended) {
      return refused(
        'run_closed',
        `run ${run} has ended, so no new work starts on it. To go on with the job, start a new run: mycs run start --title <title> --size <size>.`,
      );
    }
    return writeEvent(context, {
      run,
      by: 'agent',
      type: 'work.start',
      data: { work: newWorkId(), title, ...(part === undefined ? {} : { part }) },
    });
  });
}

/**
 * Ends a piece of work done by hand. Always accepted while it has no end yet, also while a gate
 * waits and on a paused, stopped or ended run. Throws an InputError when the run has no such open
 * work, and for the work of a running tool (it has an owner), which ends its own.
 */
export function endHandWork(
  context: WriterContext,
  input: { run: string } & Pick<EventDataOf<'work.end'>, 'work' | 'outcome' | 'reason'>,
): WriteResult<'work.end'> {
  const { run, ...data } = input;
  return withLogLock(context.projectDir, () => {
    // The open work, and whether a running tool holds it.
    const open = new Map<string, boolean>();
    for (const event of readEvents(context.projectDir)) {
      if (!isKnownEvent(event) || event.run !== run) continue;
      if (event.type === 'work.start') open.set(event.data.work, event.data.owner !== undefined);
      if (event.type === 'work.end') open.delete(event.data.work);
    }
    if (open.get(data.work) !== false) {
      const byHand = [...open].filter(([, held]) => !held).map(([work]) => work);
      const hint = open.has(data.work)
        ? 'a running tool does this work and ends it by itself'
        : byHand.length === 0
          ? 'no work by hand is open: start some with mycs work start <words>'
          : `open work: ${byHand.join(', ')}`;
      throw new InputError(`work "${data.work}" is not open in run ${run}`, hint);
    }
    return writeEvent(context, { run, by: 'agent', type: 'work.end', data });
  });
}
