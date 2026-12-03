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
const RUNS = 20;

/*
 * The bar: `mycs status --json` answers in under 100 ms at the 95th percentile on a log of 10k
 * events, through the launcher a user or agent runs. The test allows 50% on top at the 95th
 * percentile (150 ms) for a shared CI runner, and keeps the 100 ms bar at the median: the read
 * before the fold cache took 115 to 145 ms at the median here, so the test fails on it. It runs
 * in its own vitest project after the other tests (`npm run test:perf`), so they do not slow it.
 */
const P95_LIMIT_MS = 150;
const P50_LIMIT_MS = 100;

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

describe('status latency', { timeout: 60_000 }, () => {
  it(`answers status --json at ${EVENTS} events within the bar`, () => {
    // Windows runs the .cmd launcher through a shell; time the bundle there.
    const [command, prefix] =
      process.platform === 'win32'
        ? [process.execPath, [join(repoRoot, 'dist', 'mycs.mjs')]]
        : [join(repoRoot, 'bin', 'mycs'), []];
    const status = () => {
      const started = performance.now();
      const result = spawnSync(command, [...prefix, 'status', '--json'], {
        cwd: join(dir, 'project'),
        encoding: 'utf8',
        env: { ...process.env, MY_CREATIVE_STUDIO_HOME: join(dir, 'home') },
      });
      expect(result, result.stderr).toMatchObject({ status: 0 });
      return performance.now() - started;
    };
    // The first calls write the fold cache and Node's compile cache, as the first call after a
    // build does for a user.
    for (let i = 0; i < 3; i += 1) status();
    const times = Array.from({ length: RUNS }, status).sort((a, b) => a - b);

    const summary = {
      p50: Math.round(percentile(times, 50)),
      p95: Math.round(percentile(times, 95)),
    };
    expect(summary.p95, `p50 ${summary.p50} ms, p95 ${summary.p95} ms`).toBeLessThan(P95_LIMIT_MS);
    expect(summary.p50, `p50 ${summary.p50} ms, p95 ${summary.p95} ms`).toBeLessThan(P50_LIMIT_MS);
  });
});
