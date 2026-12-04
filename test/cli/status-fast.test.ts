import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { answerStatus, fastStatusOptions } from '../../src/cli/status-fast.js';
import { EVENTS_FILE, type StudioEvent } from '../../src/core/index.js';
import { ev, sampleRun, tempProject } from '../core/builders.js';
import { SLOW } from '../slow.js';

const dist = fileURLToPath(new URL('../../dist/', import.meta.url));
const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function folder(): string {
  const { dir, cleanup } = tempProject();
  cleanups.push(cleanup);
  return dir;
}

function project(events: readonly StudioEvent[] = sampleRun()): string {
  const dir = folder();
  mkdirSync(join(dir, '.my-creative-studio'));
  writeFileSync(join(dir, EVENTS_FILE), events.map((e) => `${JSON.stringify(e)}\n`).join(''));
  return dir;
}

function withSecondRun(): StudioEvent[] {
  return [
    ...sampleRun(),
    ev(
      'run.start',
      { title: 'Teaser', size: 'quick', budget_usd: 5, gates: 'steer' },
      { run: 'r2', by: 'user' },
    ),
  ];
}

describe('the plain status call', () => {
  it.each([
    [['status'], { json: false }],
    [['status', '--json'], { json: true }],
    [
      ['--project', 'p', 'status', '--run', 'r2', '--json'],
      { project: 'p', run: 'r2', json: true },
    ],
    [['status', '--project=p', '--run=r2'], { project: 'p', run: 'r2', json: false }],
  ])('reads %j', (args, options) => {
    expect(fastStatusOptions(args)).toEqual(options);
  });

  it.each([
    [[]],
    [['--json', 'status']],
    [['status', '--help']],
    [['status', 'extra']],
    [['status', '--run']],
    [['status', '--project', '--json']],
    [['say', 'status']],
    [['status', 'status']],
  ])('leaves %j to the full CLI', (args) => {
    expect(fastStatusOptions(args)).toBeNull();
  });

  it('answers a plain call, and declines what the full CLI must report', () => {
    const dir = project(withSecondRun());
    const out = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    try {
      expect(answerStatus(['status', '--json', '--project', dir], 'b1')).toBe(true);
      expect(answerStatus(['status', '--run', 'r1', '--project', dir], 'b1')).toBe(true);
      expect(out).toHaveBeenCalledTimes(2);
      expect(answerStatus(['status', '--run', 'r9', '--project', dir], 'b1')).toBe(false);
      expect(answerStatus(['status', '--project', folder()], 'b1')).toBe(false);
      appendFileSync(join(dir, EVENTS_FILE), '{not json\n');
      expect(answerStatus(['status', '--project', dir], 'b1')).toBe(false);
      expect(out).toHaveBeenCalledTimes(2);
    } finally {
      out.mockRestore();
    }
  });
});

describe('the status bundle', SLOW, () => {
  // The same call through dist/mycs.mjs (the fast path first) and straight to the full CLI.
  const both = (cwd: string, args: string[]) =>
    ['mycs.mjs', 'mycs-cli.mjs'].map((bundle) => {
      const result = spawnSync(process.execPath, [join(dist, bundle), ...args], {
        cwd,
        encoding: 'utf8',
        env: { ...process.env, MY_CREATIVE_STUDIO_HOME: folder() },
      });
      return { status: result.status, stdout: result.stdout, stderr: result.stderr };
    });

  it('answers every form of the call as the full CLI does', () => {
    const dir = project(withSecondRun());
    const elsewhere = folder();
    const calls: [string, string[]][] = [
      [dir, ['status', '--json']],
      [dir, ['status']],
      [elsewhere, ['--project', dir, 'status', '--run', 'r1', '--json']],
      [elsewhere, ['status', `--project=${dir}`, '--run=r1']],
      [dir, ['status', '--run', 'r9', '--json']],
      [elsewhere, ['status', '--json']],
      [project([]), ['status', '--json']],
      [project([]), ['status']],
    ];
    for (const [cwd, args] of calls) {
      const [fast, full] = both(cwd, args);
      expect(fast, args.join(' ')).toEqual(full);
    }
  });

  it('reports a bad log line as the full CLI does', () => {
    const dir = project();
    appendFileSync(join(dir, EVENTS_FILE), '{not json\n');

    const [fast, full] = both(dir, ['status', '--json']);

    expect(fast).toEqual(full);
    expect(fast?.status).toBe(1);
  });
});
