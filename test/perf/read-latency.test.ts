import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EVENTS_FILE, type StudioEvent } from '../../src/core/index.js';
import { ev, sampleRun } from '../core/builders.js';
import { makeTempDir, removeTempDir } from '../temp-dir.js';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const EVENTS = 10_000;
const RUNS = 30;

/*
 * The design bar: `mycs status --json` answers in under 100 ms at the 95th percentile on a log of
 * 10k events, through the launcher a user or agent runs, on the user's machine. The same bar holds
 * for the other plain reads with a fast path: `--version`, and the list commands that read the
 * log or the project (`note list`, `learn list`, `craft list`). A wall-clock bar
 * alone also measures the machine: how fast it starts Node, and how busy it is. So the test times
 * a bare Node start (the same Node running an empty script) in turns with the status call, and
 * holds only what mycs adds on top of it (launcher, bundle load, read, fold, print) to the bar
 * minus a bare Node start on a laptop (about 20 ms): 80 ms at the 95th percentile and 60 ms at the
 * median. On a laptop (p50/p95), the read before the fold cache added
 * about 85/110 ms, the fold cache without the status fast path about 50/60 ms, and the fast path
 * about 20/25 ms. It runs in its own vitest project after the other tests (`npm run test:perf`),
 * so they do not slow it.
 */
const ADDED_P95_LIMIT_MS = 80;
const ADDED_P50_LIMIT_MS = 60;

let dir: string;

function bigLog(): StudioEvent[] {
  const events: StudioEvent[] = sampleRun();
  for (let i = 0; events.length < EVENTS; i += 1) {
    events.push(
      i % 3 === 0
        ? ev('spend.reserve', { call: `c${i}`, provider: 'example', usd: 0.01 })
        : i % 3 === 1
          ? ev('spend.settle', { call: `c${i - 1}`, usd: 0.01 })
          : ev('say', { text: `step ${i} of the cut` }),
    );
  }
  return events;
}

beforeAll(() => {
  dir = makeTempDir('mycs-latency-');
  mkdirSync(join(dir, 'project', '.my-creative-studio'), { recursive: true });
  mkdirSync(join(dir, 'home'));
  const lines = bigLog().map((event) => `${JSON.stringify(event)}\n`);
  writeFileSync(join(dir, 'project', EVENTS_FILE), lines.join(''));
});

afterAll(() => removeTempDir(dir));

function percentile(sorted: readonly number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!;
}

/*
 * The bar is for the user's machine: every local run holds it (`npm run check` before each push).
 * The CI runners, macOS included, are shared virtual machines that measure themselves as much as
 * mycs: on the macOS runner a bare Node start alone had a 95th percentile of 52 ms and
 * `status --json` added p50/p95 42/84 ms; on a busy Ubuntu runner every read added 10 to 15 ms
 * more than on the runner before it (`note list` p50 61 ms, `craft list` 63 ms); Windows added
 * 70/71 ms for `craft list`. There the same test guards against a regression instead: the reads
 * before their fast paths, which loaded the full CLI bundle, added 91 to 114 ms on those runners,
 * so a median of 85 ms and a 95th percentile of 100 ms fail a lost fast path and pass a busy
 * runner.
 */
const CI_REGRESSION = process.env['CI'] === 'true';
const P50_LIMIT_MS = CI_REGRESSION ? 85 : ADDED_P50_LIMIT_MS;
const P95_LIMIT_MS = CI_REGRESSION ? 100 : ADDED_P95_LIMIT_MS;

/*
 * A busy moment of a shared runner can fail one round alone: a macOS runner once measured
 * `status --json` at an added p95 of 127 ms on a main push, where the same code had passed in its
 * pull request. So CI measures up to 3 rounds and passes when one round meets the bar, with the
 * same limits; a lost fast path is slower in every round, so it still fails, and the failure
 * names every round. A local run measures one round against the design bar, as before.
 */
const ROUNDS = CI_REGRESSION ? 3 : 1;

describe('read latency', { timeout: 60_000 * ROUNDS }, () => {
  it.each([
    [['status', '--json']],
    [['--version']],
    [['note', 'list', '--json']],
    [['learn', 'list', '--json']],
    [['craft', 'list', '--json']],
  ])(`answers %j at ${EVENTS} events within the bar`, (read) => {
    // Windows runs the .cmd launcher through a shell; time the bundle there.
    const [command, prefix] =
      process.platform === 'win32'
        ? [process.execPath, [join(repoRoot, 'dist', 'mycs.mjs')]]
        : [join(repoRoot, 'bin', 'mycs'), []];
    const empty = join(dir, 'empty.mjs');
    writeFileSync(empty, '');
    const timed = (bin: string, args: string[]) => {
      const started = performance.now();
      const result = spawnSync(bin, args, {
        cwd: join(dir, 'project'),
        encoding: 'utf8',
        env: { ...process.env, MY_CREATIVE_STUDIO_HOME: join(dir, 'home') },
      });
      expect(result, result.stderr).toMatchObject({ status: 0 });
      return performance.now() - started;
    };
    const status = () => timed(command, [...prefix, ...read]);
    const bare = () => timed(process.execPath, [empty]);
    // The first calls write the fold cache and Node's compile cache, as the first call after a
    // build does for a user.
    for (let i = 0; i < 3; i += 1) {
      status();
      bare();
    }
    const round = (index: number) => {
      // Taken in turns, so a busy moment of the machine slows both alike.
      const statusTimes: number[] = [];
      const bareTimes: number[] = [];
      for (let i = 0; i < RUNS; i += 1) {
        statusTimes.push(status());
        bareTimes.push(bare());
      }
      statusTimes.sort((a, b) => a - b);
      bareTimes.sort((a, b) => a - b);
      const at = (p: number) => ({
        status: Math.round(percentile(statusTimes, p)),
        bare: Math.round(percentile(bareTimes, p)),
        added: Math.round(percentile(statusTimes, p) - percentile(bareTimes, p)),
      });
      const [p50, p95] = [at(50), at(95)];
      return {
        met: p95.added < P95_LIMIT_MS && p50.added < P50_LIMIT_MS,
        report:
          `round ${index + 1}: ${read.join(' ')} p50 ${p50.status} ms, p95 ${p95.status} ms; ` +
          `bare Node p50 ${p50.bare} ms, p95 ${p95.bare} ms; ` +
          `added by mycs p50 ${p50.added} ms, p95 ${p95.added} ms`,
      };
    };
    const reports: string[] = [];
    let met = false;
    for (let index = 0; index < ROUNDS && !met; index += 1) {
      const result = round(index);
      console.log(result.report);
      reports.push(result.report);
      met = result.met;
    }

    expect(
      met,
      `no round kept the added time under p50 ${P50_LIMIT_MS} ms and p95 ${P95_LIMIT_MS} ms: ${reports.join('; ')}`,
    ).toBe(true);
  });
});
