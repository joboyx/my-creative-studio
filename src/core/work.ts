import { withLogLock } from './log-lock.js';
import { readEvents } from './log.js';
import { ownerEnded } from './process-owner.js';
import { type EventDataOf, type EventOf, type StudioEvent, isKnownEvent } from './schema/event.js';
import { redactText } from './secrets.js';
import { type WriterContext, writeEvent } from './writer.js';

/**
 * The records of work under way: `work.start` and `work.end`. The tool runtime writes both for a
 * tool run, and names its process (`owner`). A process that was killed writes no end, so
 * `closeDeadWork` writes it. The fold never looks at processes: it only reads the records.
 *
 * @module
 */

// The longest reason a record keeps: one line under a tile of the studio page.
const MAX_REASON = 160;

/**
 * Follows the open work of a project over its events, oldest first: a start opens it, and its
 * end, or the end or the stop of its run, closes it. `open` maps a key per piece of work to its
 * start, and is changed in place.
 */
export function followWork(open: Map<string, EventOf<'work.start'>>, event: StudioEvent): void {
  if (!isKnownEvent(event)) return;
  if (event.type === 'work.start') open.set(`${event.run}\0${event.data.work}`, event);
  if (event.type === 'work.end') open.delete(`${event.run}\0${event.data.work}`);
  if (event.type === 'run.end' || event.type === 'run.stop') {
    for (const [key, start] of open) if (start.run === event.run) open.delete(key);
  }
}

/**
 * Tells whether a process of this machine held a piece of work and runs no more.
 */
export function isDeadWork(start: EventOf<'work.start'>): boolean {
  return start.data.owner !== undefined && ownerEnded(start.data.owner);
}

/**
 * Closes the open work of the project whose process died (killed or crashed) with a `work.end`
 * of outcome `lost`. Work with no owner (by hand) and work of another machine stays open. It
 * takes the log lock and writes only when there is such work. `mycs run start`, every tool run
 * and the page server call it. Returns the closed work ids.
 */
export function closeDeadWork(context: WriterContext): string[] {
  const dead = () => {
    const open = new Map<string, EventOf<'work.start'>>();
    for (const event of readEvents(context.projectDir)) followWork(open, event);
    return [...open.values()].filter(isDeadWork);
  };
  if (dead().length === 0) return [];
  // Read again under the lock: the process may have written its own end just before it ended.
  return withLogLock(context.projectDir, () =>
    dead().map(({ run, data }) => {
      writeEvent(context, {
        run,
        by: 'studio',
        type: 'work.end',
        data: { work: data.work, outcome: 'lost', reason: 'its process ended before it finished' },
      });
      return data.work;
    }),
  );
}

/**
 * Writes the end of a tool run, with a short reason. A tool run must keep its own result or
 * error, so a write that fails becomes a process warning; once this process ended,
 * `closeDeadWork` closes the work.
 */
export function endToolWork(
  context: WriterContext,
  run: string,
  data: EventDataOf<'work.end'>,
): void {
  const { reason, ...end } = data;
  try {
    writeEvent(context, {
      run,
      by: 'studio',
      type: 'work.end',
      data: { ...end, ...(reason === undefined ? {} : { reason: shortReason(reason) }) },
    });
  } catch (error) {
    process.emitWarning(`the end of ${end.work} was not recorded: ${(error as Error).message}`);
  }
}

/*
 * The first line of a reason, cut to a length that reads well. The keys go first: a cut key would
 * no longer match, and the log writer would keep the rest of it.
 */
function shortReason(reason: string): string {
  const line = redactText(reason).trim().split('\n', 1)[0]!.trim();
  return line.length > MAX_REASON ? `${line.slice(0, MAX_REASON - 1).trimEnd()}…` : line;
}
