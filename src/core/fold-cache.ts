import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { EVENTS_FILE, parseEventLine } from './log.js';
import { STUDIO_DIR } from './project-folder.js';
import { fold, foldInto } from './projection.js';
import type { RunState } from './run-state.js';
import type { StudioEvent } from './schema/event.js';

/**
 * The fold cache of a project, relative to the project folder: the run states of the event log
 * up to a byte offset, so a read folds only the events written after it.
 */
export const FOLD_CACHE_FILE = join(STUDIO_DIR, 'cache', 'fold.json');

/*
 * What the cache file holds. The log is append-only, so the states stay right for every log that
 * starts with the same `size` bytes: the cache checks that the line that ended there (`tail`,
 * which holds the event's unique id) is still there, else it reads the whole log again.
 */
interface FoldCache {
  // The build of the CLI that wrote it; another build may fold differently.
  build: string;
  // The bytes of the log the states cover: whole lines only.
  size: number;
  // The number of lines in those bytes, so a bad line after them gets its right line number.
  lines: number;
  // The last line in those bytes, without its line break.
  tail: string;
  // The run of each `run.start` in those bytes, in log order.
  starts: string[];
  // The folded state of each run read so far.
  runs: Record<string, RunState>;
}

/**
 * The run a read picks from the runs the log started, in log order; undefined for none.
 */
export type RunPicker = (starts: readonly string[]) => string | undefined;

/**
 * Reads the run state of one run of a project, as `fold(readEvents(projectDir), run)` does, with
 * the fold cache: only the events after the cached offset are parsed, checked and folded. `pick`
 * chooses the run from the runs the log started; with none, the state is the empty fold. `build`
 * names the CLI build, so a cache written by another build is not used. A cache that is missing,
 * unreadable, from another build, or whose log was changed other than by appending is rebuilt
 * from the whole log. The state is the same either way; a cache that cannot be written (a
 * read-only project folder) only makes the next read slower.
 */
export function readRunState(
  projectDir: string,
  build: string,
  pick: RunPicker,
): { run: string | undefined; state: RunState } {
  const logFile = join(projectDir, EVENTS_FILE);
  const cacheFile = join(projectDir, FOLD_CACHE_FILE);
  const log = readLog(logFile);
  const cached = log === null ? null : usableCache(cacheFile, build, log.bytes);
  const base: FoldCache = cached ?? { build, size: 0, lines: 0, tail: '', starts: [], runs: {} };
  const text = log === null ? '' : log.bytes.subarray(base.size).toString('utf8');

  // The new lines, numbered on from the cached ones; a bad line throws as in readEvents.
  const segments = text.split('\n');
  const fresh: StudioEvent[] = [];
  segments.forEach((segment, index) => {
    if (segment.trim() !== '') fresh.push(parseEventLine(segment, base.lines + index + 1, logFile));
  });
  const starts = [...base.starts, ...fresh.filter((e) => e.type === 'run.start').map((e) => e.run)];
  const run = pick(starts);
  if (run === undefined) return { run, state: fold([]) };

  // A run the cache has not folded yet needs the events before the offset too.
  const known = base.runs[run];
  const before =
    known === undefined && log !== null && base.size > 0
      ? eventsBefore(log.bytes, base, logFile)
      : [];
  const runs: Record<string, RunState> = {};
  // The cached states were parsed for this read only, so they are folded on in place.
  for (const [id, state] of Object.entries(base.runs)) runs[id] = foldInto(state, fresh, id);
  runs[run] ??= fold([...before, ...fresh], run);
  const state = runs[run];

  // Cache whole lines only: a line still being written (no line break yet) is folded, not kept.
  const complete = segments.at(-1) === '';
  const changed = cached === null || fresh.length > 0 || known === undefined;
  if (log !== null && log.bytes.length > 0 && complete && changed) {
    writeCache(cacheFile, {
      build,
      size: log.bytes.length,
      lines: base.lines + segments.length - 1,
      tail: segments.findLast((line) => line.trim() !== '') ?? base.tail,
      starts,
      runs,
    });
  }
  return { run, state };
}

function readLog(file: string): { bytes: Buffer } | null {
  try {
    return { bytes: readFileSync(file) };
  } catch (error) {
    // A missing log reads as no events, as in readEvents.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

// The cache when it was written by this build for a log that starts with the same bytes.
function usableCache(file: string, build: string, bytes: Buffer): FoldCache | null {
  let cache: FoldCache;
  try {
    cache = JSON.parse(readFileSync(file, 'utf8')) as FoldCache;
  } catch {
    // No cache yet, or one cut short by a crash: fold the whole log and write it again.
    return null;
  }
  if (cache.build !== build || typeof cache.size !== 'number' || cache.size > bytes.length) {
    return null;
  }
  const end = Buffer.from(`${cache.tail}\n`, 'utf8');
  const start = cache.size - end.length;
  if (start < 0 || !bytes.subarray(start, cache.size).equals(end)) return null;
  return cache;
}

function eventsBefore(bytes: Buffer, cache: FoldCache, file: string): StudioEvent[] {
  const events: StudioEvent[] = [];
  bytes
    .subarray(0, cache.size)
    .toString('utf8')
    .split('\n')
    .forEach((text, index) => {
      if (text.trim() !== '') events.push(parseEventLine(text, index + 1, file));
    });
  return events;
}

function writeCache(file: string, cache: FoldCache): void {
  const temp = `${file}.${process.pid}.tmp`;
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(temp, JSON.stringify(cache));
    // A rename replaces the file in one step, so a reader never sees half a cache.
    renameSync(temp, file);
  } catch (error) {
    // A project folder this user cannot write to still reads; only the cache is lost.
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') return;
    throw error;
  }
}
