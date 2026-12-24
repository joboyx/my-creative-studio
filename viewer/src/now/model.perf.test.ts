import { expect, it } from 'vitest';
import {
  type AssetRecord,
  type EventDataOf,
  type EventType,
  type StudioEvent,
  fold,
} from '../../../src/core/pure.js';
import { LogBuilder } from '../model/run-fixture.js';
import { buildNow } from './model.js';

/*
 * The Now view builds its model again with every event of a live run, so on a long run the build
 * must stay a small part of the 300 ms an event may take to show on the page
 * (`e2e/budgets.spec.ts`). On a laptop the build of this log takes about 15 ms at the median; a
 * search of all the checks or lines for each part or result made it 145 to 240 ms. The limit fails
 * such a search and leaves room for a busy shared runner. Like the timed tests of `test/perf/`, it
 * runs alone after the others (`npm run test:perf`).
 */
const LIMIT_MS = 100;
const PARTS = 50;
const VERSIONS = 20;
const CHECKS = 10_050;
const EVENTS = 20_100;

function bigJob(): { events: StudioEvent[]; assets: AssetRecord[] } {
  const start = Date.UTC(2026, 0, 5, 9);
  const log = new LogBuilder();
  const { events } = log;
  const add = <T extends EventType>(type: T, data: EventDataOf<T>) => {
    log.add(type, 'agent', data);
    // One second between events: the builder's minute would give each result a line of its own.
    events.at(-1)!.at = new Date(start + events.length * 1000).toISOString();
  };
  const assets: AssetRecord[] = [];
  add('run.start', { title: 'Big job', size: 'standard', budget_usd: 0, gates: 'checkpoints' });
  for (let n = 0; n < PARTS * VERSIONS; n += 1) {
    const asset = `as_${String(n).padStart(26, '0')}`;
    assets.push({
      ...{ v: 1, id: asset, path: `assets/${asset}.mp4`, type: 'video', cost_usd: 0 },
      ...{ hash: `sha256:${'0'.repeat(64)}`, parents: [] },
      made: { tool: 'video.cut', deterministic: true },
      rights: { source: null, licence: 'public-domain', ai_made: false, people: [] },
    });
    const deliverable = `clip-${String((n % PARTS) + 1).padStart(2, '0')}`;
    add('asset.add', { asset });
    add('version.add', { deliverable, version: Math.floor(n / PARTS) + 1, asset });
  }
  for (let n = 0; events.length < EVENTS; n += 1) {
    const { id: asset } = assets[n % assets.length]!;
    const check = { id: `ck_${n}`, asset, name: `reviewer-${n}`, kind: 'reviewed' } as const;
    if (n < CHECKS) add('check', { ...check, verdict: n % 7 === 0 ? 'fail' : 'pass' });
    if (events.length < EVENTS) add('say', { text: `Step ${n} of the cut` });
  }
  return { events, assets };
}

it(`builds the Now view of a run with ${EVENTS} events in under ${LIMIT_MS} ms`, () => {
  const { events, assets } = bigJob();
  const input = { state: fold(events), events, assets };
  expect(buildNow(input).files).toHaveLength(PARTS);
  const times = Array.from({ length: 15 }, () => {
    const started = performance.now();
    buildNow(input);
    return performance.now() - started;
  }).sort((a, b) => a - b);
  console.log(`Now view model: p50 ${times[7]!.toFixed(1)} ms (limit ${LIMIT_MS} ms)`);
  expect(times[7]).toBeLessThan(LIMIT_MS);
});
