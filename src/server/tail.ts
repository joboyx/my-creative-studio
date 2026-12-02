import {
  type FSWatcher,
  closeSync,
  existsSync,
  openSync,
  readSync,
  statSync,
  watch,
} from 'node:fs';
import { join } from 'node:path';
import { ASSETS_FILE, EVENTS_FILE } from '../core/log.js';
import { STUDIO_DIR } from '../core/project-folder.js';

/**
 * How often the tail reads the logs when no file change was reported, in milliseconds. A watch
 * can miss or merge changes (network folders, some editors), so the tail also reads on a timer.
 */
export const POLL_MS = 1000;

/**
 * One complete line of a project log, as the event stream sends it.
 */
export interface LogLine {
  /**
   * `event` for a line of `events.jsonl`, `asset` for a line of `assets.jsonl`.
   */
  kind: 'event' | 'asset';
  /**
   * The 0-based index of the line among the non-blank lines of its file: the same index as the
   * item in the `events` or `assets` list of `/api/bootstrap`.
   */
  index: number;
  /**
   * The line as written: one JSON record.
   */
  text: string;
}

/*
 * The complete lines of one append-only file, read from where the last read stopped. A line that
 * is still being written (no newline yet) waits in `partial` until it is complete.
 */
class FileLines {
  readonly lines: string[] = [];
  private offset = 0;
  private partial = Buffer.alloc(0);

  constructor(private readonly path: string) {}

  readNew(): string[] {
    if (!existsSync(this.path)) return [];
    const size = statSync(this.path).size;
    if (size <= this.offset) return [];
    const chunk = Buffer.alloc(size - this.offset);
    const fd = openSync(this.path, 'r');
    try {
      readSync(fd, chunk, 0, chunk.length, this.offset);
    } finally {
      closeSync(fd);
    }
    this.offset = size;
    // Split on the newline byte before decoding, so a character split across reads stays whole.
    const data = Buffer.concat([this.partial, chunk]);
    const end = data.lastIndexOf(0x0a);
    this.partial = data.subarray(end + 1);
    const added = data
      .subarray(0, end + 1)
      .toString('utf8')
      .split('\n')
      .filter((line) => line.trim() !== '');
    this.lines.push(...added);
    return added;
  }
}

/**
 * Follows the event log and the asset records of one project and hands each new complete line to
 * the subscribers. It reads when the studio folder reports a change and every `POLL_MS`.
 */
export class LogTail {
  private readonly events: FileLines;
  private readonly assets: FileLines;
  private readonly listeners = new Set<(lines: LogLine[]) => void>();
  private watcher: FSWatcher | undefined;
  private timer: NodeJS.Timeout | undefined;

  /**
   * Makes a tail of the logs in `projectDir`; `start` begins to follow them.
   */
  constructor(private readonly projectDir: string) {
    this.events = new FileLines(join(projectDir, EVENTS_FILE));
    this.assets = new FileLines(join(projectDir, ASSETS_FILE));
  }

  /**
   * Starts to watch the studio folder and to read on the timer.
   */
  start(): void {
    this.watcher = watch(join(this.projectDir, STUDIO_DIR), () => this.read());
    this.timer = setInterval(() => this.read(), POLL_MS);
  }

  /**
   * Stops the watch and the timer.
   */
  stop(): void {
    this.watcher?.close();
    clearInterval(this.timer);
  }

  /**
   * Reads the new lines of both files and hands them to the subscribers: the asset lines first.
   * The event log is read before the asset records: the writer appends an asset record before
   * its `asset.add` event, so every `asset.add` read here has its record on disk by the time the
   * asset records are read, and the record goes out first.
   */
  read(): void {
    const firstEvent = this.events.lines.length;
    const newEvents = this.events.readNew();
    const firstAsset = this.assets.lines.length;
    const newAssets = this.assets.readNew();
    const lines = [
      ...newAssets.map((text, i): LogLine => ({ kind: 'asset', index: firstAsset + i, text })),
      ...newEvents.map((text, i): LogLine => ({ kind: 'event', index: firstEvent + i, text })),
    ];
    if (lines.length === 0) return;
    for (const listener of [...this.listeners]) listener(lines);
  }

  /**
   * Catches up with the files, then subscribes `listener` to every later line. Returns the lines
   * a new client needs first: every asset record (a client keeps one copy per asset id), then the
   * event lines after `lastEvent` (all of them for -1), and a function that unsubscribes.
   */
  subscribe(
    lastEvent: number,
    listener: (lines: LogLine[]) => void,
  ): { backlog: LogLine[]; unsubscribe: () => void } {
    this.read();
    const backlog = [
      ...this.assets.lines.map((text, index): LogLine => ({ kind: 'asset', index, text })),
      ...this.events.lines
        .map((text, index): LogLine => ({ kind: 'event', index, text }))
        .slice(Math.max(0, lastEvent + 1)),
    ];
    this.listeners.add(listener);
    return { backlog, unsubscribe: () => this.listeners.delete(listener) };
  }
}
