import { appendFileSync, chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { FOLD_CACHE_FILE, readRunState } from '../../src/core/fold-cache.js';
import {
  EVENTS_FILE,
  RunFormatError,
  type StudioEvent,
  fold,
  readEvents,
} from '../../src/core/index.js';
import { ev, sampleRun, tempProject } from './builders.js';

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function project(): string {
  const { dir, cleanup } = tempProject();
  cleanups.push(cleanup);
  mkdirSync(dirname(join(dir, EVENTS_FILE)), { recursive: true });
  return dir;
}

function append(dir: string, events: readonly StudioEvent[]): void {
  appendFileSync(join(dir, EVENTS_FILE), events.map((e) => `${JSON.stringify(e)}\n`).join(''));
}

const latest = (starts: readonly string[]) => starts.at(-1);

// What a read without the cache gives: the whole log read and folded for the run it picks.
function uncached(dir: string, pick = latest) {
  const events = readEvents(dir);
  const run = pick(events.filter((e) => e.type === 'run.start').map((e) => e.run));
  return { run, state: run === undefined ? fold([]) : fold(events, run) };
}

function secondRun(): StudioEvent[] {
  const opts = { run: 'r2', by: 'user' as const };
  return [
    ev('run.start', { title: 'Teaser', size: 'quick', budget_usd: 5, gates: 'steer' }, opts),
    ev('say', { text: 'cutting the teaser' }, { run: 'r2' }),
  ];
}

describe('the fold cache', () => {
  it('gives the same state as folding the whole log, across appends and runs', () => {
    const dir = project();
    const [first, ...rest] = sampleRun();
    append(dir, [first!]);
    expect(readRunState(dir, 'b1', latest)).toEqual(uncached(dir));

    append(dir, rest);
    expect(readRunState(dir, 'b1', latest)).toEqual(uncached(dir));

    append(dir, secondRun());
    expect(readRunState(dir, 'b1', latest)).toEqual(uncached(dir));
    // A run the cache has not folded yet, read after the others.
    const r1 = () => 'r1';
    expect(readRunState(dir, 'b1', r1)).toEqual(uncached(dir, r1));
    append(dir, [ev('say', { text: 'more of r1' })]);
    expect(readRunState(dir, 'b1', r1)).toEqual(uncached(dir, r1));
  });

  it('folds the whole log again when the log was changed other than by appending', () => {
    const dir = project();
    append(dir, sampleRun());
    readRunState(dir, 'b1', latest);

    // Longer, but not the same lines: a log replaced by another run's log.
    const size = readFileSync(join(dir, EVENTS_FILE)).length;
    writeFileSync(join(dir, EVENTS_FILE), '');
    while (readFileSync(join(dir, EVENTS_FILE)).length <= size) append(dir, secondRun());

    expect(readRunState(dir, 'b1', latest)).toEqual(uncached(dir));
  });

  it('does not use a cache written by another build', () => {
    const dir = project();
    append(dir, sampleRun());
    readRunState(dir, 'b1', latest);
    const cacheFile = join(dir, FOLD_CACHE_FILE);
    const cache = JSON.parse(readFileSync(cacheFile, 'utf8')) as { runs: Record<string, unknown> };
    // A wrong state under the right offset: only a build check keeps it from being used.
    cache.runs.r1 = fold([]);
    writeFileSync(cacheFile, JSON.stringify(cache));

    expect(readRunState(dir, 'b2', latest)).toEqual(uncached(dir));
  });

  it('folds a last line that is still being written, but caches only whole lines', () => {
    const dir = project();
    append(dir, sampleRun());
    const last = ev('say', { text: 'half written' });
    appendFileSync(join(dir, EVENTS_FILE), JSON.stringify(last));

    expect(readRunState(dir, 'b1', latest)).toEqual(uncached(dir));
    appendFileSync(join(dir, EVENTS_FILE), '\n');
    append(dir, [ev('say', { text: 'next' })]);
    expect(readRunState(dir, 'b1', latest)).toEqual(uncached(dir));
  });

  it('names the right line of a bad line written after the cached part', () => {
    const dir = project();
    append(dir, sampleRun());
    readRunState(dir, 'b1', latest);
    appendFileSync(join(dir, EVENTS_FILE), '\n{not json\n');
    const line = readFileSync(join(dir, EVENTS_FILE), 'utf8').split('\n').indexOf('{not json') + 1;

    expect(() => readRunState(dir, 'b1', latest)).toThrow(RunFormatError);
    expect(() => readRunState(dir, 'b1', latest)).toThrow(`line ${line}`);
  });

  it.skipIf(process.getuid?.() === 0)('still reads a project folder it cannot write to', () => {
    const dir = project();
    append(dir, sampleRun());
    const studio = dirname(join(dir, EVENTS_FILE));
    chmodSync(studio, 0o555);
    cleanups.unshift(() => chmodSync(studio, 0o755));

    expect(readRunState(dir, 'b1', latest)).toEqual(uncached(dir));
  });

  it('gives no run and the empty state for a project with no log', () => {
    expect(readRunState(project(), 'b1', latest)).toEqual({ run: undefined, state: fold([]) });
  });

  it('equals the fold of the whole log for any split of any log into two writes', () => {
    const say = fc.string().map((text) => () => ev('say', { text }));
    const start = fc
      .constantFrom('r1', 'r2')
      .map(
        (run) => () =>
          ev('run.start', { title: run, size: 'quick', budget_usd: 1, gates: 'steer' }, { run }),
      );
    const spend = fc
      .record({ call: fc.constantFrom('c1', 'c2'), usd: fc.integer({ min: 0, max: 500 }) })
      .map(
        ({ call, usd }) =>
          () =>
            ev('spend.reserve', { call, provider: 'example', usd: usd / 100 }),
      );
    const settle = fc
      .record({ call: fc.constantFrom('c1', 'c2'), usd: fc.integer({ min: 0, max: 500 }) })
      .map(
        ({ call, usd }) =>
          () =>
            ev('spend.settle', { call, usd: usd / 100 }),
      );
    const log = fc.array(fc.oneof(say, start, spend, settle), { maxLength: 30 });
    /*
     * One project folder for all the cases, with an empty log and no cache at the start of each:
     * the same start as a new folder, without a temp folder per case, which is slow on Windows.
     */
    const dir = project();
    const logFile = join(dir, EVENTS_FILE);
    const cacheFile = join(dir, FOLD_CACHE_FILE);

    fc.assert(
      fc.property(log, fc.nat(), fc.constantFrom('r1', 'r2', 'latest'), (makers, cut, which) => {
        const events = makers.map((make) => make());
        const at = events.length === 0 ? 0 : cut % (events.length + 1);
        const pick =
          which === 'latest'
            ? latest
            : (starts: readonly string[]) => (starts.includes(which) ? which : undefined);
        writeFileSync(logFile, '');
        rmSync(cacheFile, { force: true });
        append(dir, events.slice(0, at));
        readRunState(dir, 'b1', pick);
        append(dir, events.slice(at));

        expect(readRunState(dir, 'b1', pick)).toEqual(uncached(dir, pick));
      }),
      { numRuns: 60 },
    );
  });
});
