import {
  appendFileSync,
  closeSync,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
} from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { withLogLock } from './log-lock.js';
import { STUDIO_DIR } from './project-folder.js';
import { type AssetRecord, assetRecord } from './schema/asset.js';
import {
  type EventInputOf,
  type EventOf,
  type EventType,
  type KnownEvent,
  type StudioEvent,
  envelope,
  eventSchemaOf,
  FORMAT_VERSION,
  isEventType,
} from './schema/event.js';
import { newAssetId, newEventId } from './schema/ids.js';
import { redactValue } from './secrets.js';

/**
 * The event log of a project, relative to the project folder.
 */
export const EVENTS_FILE = join(STUDIO_DIR, 'events.jsonl');

/**
 * The asset records of a project, relative to the project folder.
 */
export const ASSETS_FILE = join(STUDIO_DIR, 'assets.jsonl');

/**
 * A line of the run format that does not parse or does not match its schema. `line` is the
 * 1-based line number in the file, when the error comes from a file.
 */
export class RunFormatError extends Error {
  /**
   * The 1-based line number of the bad line, or undefined for a value that is not from a file.
   */
  readonly line: number | undefined;

  /**
   * The full path of the file with the bad line, or undefined for a value that is not from a file.
   */
  readonly file: string | undefined;

  /**
   * Makes the error; the message names the line when there is one.
   */
  constructor(message: string, line?: number, file?: string) {
    super(line === undefined ? message : `line ${line}: ${message}`);
    this.name = 'RunFormatError';
    this.line = line;
    this.file = file;
  }
}

// The writer input types live with the event schema, so the browser-safe core can use them.
export type { EventInput, EventInputOf } from './schema/event.js';

/**
 * What a writer gives to `appendAsset`: the record without `v`, and `id` when the writer has one.
 */
export type AssetInput = Omit<AssetRecord, 'v' | 'id'> & { id?: string };

function describe(error: z.ZodError): string {
  return z.prettifyError(error).replaceAll('\n', ' ');
}

function validateEvent(value: unknown, line?: number, file?: string): StudioEvent {
  const head = envelope.safeParse(value);
  if (!head.success) {
    throw new RunFormatError(`invalid event: ${describe(head.error)}`, line, file);
  }
  // A valid envelope with a type this version does not know is kept as it is (forward compatible).
  if (!isEventType(head.data.type)) return head.data;
  const full = eventSchemaOf(head.data.type).safeParse(value);
  if (!full.success) {
    throw new RunFormatError(
      `invalid "${head.data.type}" event: ${describe(full.error)}`,
      line,
      file,
    );
  }
  return full.data;
}

/**
 * Validates one event and appends it as one line to the project's event log. Every event goes
 * through this function. It adds `v`, `id` and `at`, writes the line with one write call, and
 * returns the full event. It throws a RunFormatError for an unknown type or invalid data.
 *
 * The time stamp and the append happen under the project's log lock, so no other process can
 * append between them: the times in the log never go back, also when several `mycs` processes
 * write at once (`mycs batch`). The stamp is the later of this process's clock and the time of
 * the last event in the log, because the clocks of two processes can differ by a few
 * milliseconds: on Windows each Node process sets its fine clock from the coarse system clock
 * when it starts.
 */
export function appendEvent<T extends EventType>(
  projectDir: string,
  input: EventInputOf<T>,
): EventOf<T> {
  if (!isEventType(input.type)) throw new RunFormatError(`unknown event type "${input.type}"`);
  // A provider key never reaches the log, the hooks or the printed event (see secrets.ts).
  const event = validateEvent({
    v: FORMAT_VERSION,
    id: newEventId(),
    at: new Date().toISOString(),
    run: input.run,
    by: input.by,
    type: input.type,
    data: redactValue(input.data),
  }) as EventOf<T>;
  withLogLock(projectDir, () => {
    const now = new Date().toISOString();
    const last = lastEventAt(join(projectDir, EVENTS_FILE));
    // ISO times in UTC sort as text.
    event.at = last !== undefined && last > now ? last : now;
    appendLine(projectDir, EVENTS_FILE, event);
  });
  for (const listener of [...listeners]) {
    try {
      listener(projectDir, event);
    } catch (error) {
      // The line is written; a listener that fails must not turn the append into a failure.
      process.emitWarning(error instanceof Error ? error : String(error), 'EventListenerError');
    }
  }
  return event;
}

/**
 * A function `appendEvent` calls after it writes an event line, with the project folder it wrote
 * to and the full event.
 */
export type EventAppendedListener = (projectDir: string, event: KnownEvent) => void;

const listeners = new Set<EventAppendedListener>();

/**
 * Registers a listener that `appendEvent` calls after each event line is written, in this
 * process. A listener that throws does not fail the append; its error becomes a process warning.
 * Returns a function that removes the listener.
 */
export function onEventAppended(listener: EventAppendedListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Validates one asset record and appends it as one line to the project's asset records. It adds
 * `v`, and an `id` when the input has none, and returns the full record.
 */
export function appendAsset(projectDir: string, input: AssetInput): AssetRecord {
  const parsed = assetRecord.safeParse({
    ...redactValue(input),
    v: FORMAT_VERSION,
    id: input.id ?? newAssetId(),
  });
  if (!parsed.success) {
    throw new RunFormatError(`invalid asset record: ${describe(parsed.error)}`);
  }
  appendLine(projectDir, ASSETS_FILE, parsed.data);
  return parsed.data;
}

const TAIL_CHUNK = 4096;

/*
 * The `at` of the last line of an event log, read from the end of the file, or undefined when
 * the log does not exist yet or is empty.
 */
function lastEventAt(file: string): string | undefined {
  let fd: number;
  try {
    fd = openSync(file, 'r');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  try {
    let start = fstatSync(fd).size;
    let tail = Buffer.alloc(0);
    while (start > 0) {
      const length = Math.min(TAIL_CHUNK, start);
      start -= length;
      const chunk = Buffer.alloc(length);
      readSync(fd, chunk, 0, length, start);
      tail = Buffer.concat([chunk, tail]);
      // Every line ends with a newline; the last line starts after the newline before it.
      const end = tail.at(-1) === 0x0a ? tail.length - 1 : tail.length;
      const before = end === 0 ? -1 : tail.lastIndexOf(0x0a, end - 1);
      if (before !== -1 || start === 0) {
        const line = tail.subarray(before + 1, end).toString('utf8');
        if (line === '') return undefined;
        const at = (JSON.parse(line) as { at?: unknown }).at;
        return typeof at === 'string' ? at : undefined;
      }
    }
    return undefined;
  } finally {
    closeSync(fd);
  }
}

function appendLine(projectDir: string, file: string, value: unknown): void {
  mkdirSync(join(projectDir, STUDIO_DIR), { recursive: true });
  // One write call per line: appends from several processes do not interleave inside a line.
  appendFileSync(join(projectDir, file), `${JSON.stringify(value)}\n`);
}

/**
 * Parses one event line. `line` is its 1-based line number and `file` its file, for the error.
 */
export function parseEventLine(text: string, line: number, file?: string): StudioEvent {
  return validateEvent(parseJson(text, line, file), line, file);
}

/**
 * Reads every event of a project in log order. A missing log reads as no events. A bad line
 * throws a RunFormatError that names its file and line number; an unknown event type is kept.
 */
export function readEvents(projectDir: string): StudioEvent[] {
  const file = join(projectDir, EVENTS_FILE);
  return readLines(file).map(({ text, line }) => parseEventLine(text, line, file));
}

/**
 * Reads every asset record of a project in file order. A missing file reads as no records.
 */
export function readAssets(projectDir: string): AssetRecord[] {
  const file = join(projectDir, ASSETS_FILE);
  return readLines(file).map(({ text, line }) => {
    const parsed = assetRecord.safeParse(parseJson(text, line, file));
    if (!parsed.success) {
      throw new RunFormatError(`invalid asset record: ${describe(parsed.error)}`, line, file);
    }
    return parsed.data;
  });
}

function parseJson(text: string, line: number, file?: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new RunFormatError('not valid JSON', line, file);
  }
}

function readLines(path: string): { text: string; line: number }[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split('\n')
    .map((text, index) => ({ text, line: index + 1 }))
    .filter(({ text }) => text.trim() !== '');
}
