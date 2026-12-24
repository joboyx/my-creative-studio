import { LogLockError } from '../core/log-lock.js';
import { RunFormatError, parseEventLine } from '../core/log.js';
import type { EventOf } from '../core/schema/event.js';
import { closeDeadWork, followWork, isDeadWork } from '../core/work.js';
import type { WriterContext } from '../core/writer.js';
import type { LogLine, LogTail } from './tail.js';

/**
 * How often the page server asks whether the processes of the open work still run, in
 * milliseconds.
 */
export const WORK_CHECK_MS = 2000;

// The events that open or close work. The other lines, most of the log, are not parsed.
const WORK_LINE = /"type":"(?:work|run)\./;

/*
 * The file-system errors of a write that can work later: a full disk or quota, a folder that takes
 * no writes now, and on Windows a file that another process has open.
 */
const CANNOT_WRITE_NOW = new Set(['ENOSPC', 'EDQUOT', 'EACCES', 'EPERM', 'EROFS', 'EBUSY']);

const canPass = (error: unknown): boolean =>
  error instanceof LogLockError ||
  error instanceof RunFormatError ||
  CANNOT_WRITE_NOW.has((error as NodeJS.ErrnoException).code ?? '');

/**
 * Closes the open work of a project soon after its process died (`closeDeadWork`), so an open
 * page never shows it as going on. It asks only while a process holds open work, and writes only
 * when one died. Returns the function that stops the watch.
 */
export function watchWork(context: WriterContext, tail: LogTail): () => void {
  const open = new Map<string, EventOf<'work.start'>>();
  let timer: NodeJS.Timeout | undefined;
  /*
   * Another process can hold the log for long, the disk can be full, and a line that a full disk
   * cut does not parse. The server goes on: the next check tries again, and every page request
   * reports a bad line.
   */
  const survive = (step: () => void): void => {
    try {
      step();
    } catch (error) {
      if (!canPass(error)) throw error;
    }
  };
  const check = (): void => {
    if ([...open.values()].some(isDeadWork)) survive(() => closeDeadWork(context));
  };
  const follow = (lines: LogLine[]): void => {
    for (const { kind, text, index } of lines) {
      if (kind !== 'event' || !WORK_LINE.test(text)) continue;
      survive(() => followWork(open, parseEventLine(text, index + 1)));
    }
    const held = [...open.values()].some((start) => start.data.owner !== undefined);
    if (held) timer ??= setInterval(check, WORK_CHECK_MS);
    else {
      clearInterval(timer);
      timer = undefined;
    }
  };
  const { backlog, unsubscribe } = tail.subscribe(-1, follow);
  follow(backlog);
  return () => {
    unsubscribe();
    clearInterval(timer);
  };
}
