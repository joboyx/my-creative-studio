import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readEvents } from '../src/core/index.js';
import { cliRunner } from './cli/bundle.js';
import { talk } from './cli/media.js';
import { SLOW } from './slow.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

/*
 * `mycs batch` and `mycs bench` run the real ffmpeg on media made here with lavfi; no media file
 * is committed.
 */

let project: string;
let home: string;

beforeEach(() => {
  project = makeTempDir('mycs-batch-');
  home = makeTempDir('mycs-home-');
});

afterEach(() => {
  removeTempDir(project);
  removeTempDir(home);
});

const cli = cliRunner({ project: () => project, home: () => home });

/**
 * Starts a quick run with the talk sample as a source; returns its asset id.
 */
function startWithSource(gates = 'autopilot'): string {
  cli.ok('init');
  cli.ok(
    ...['run', 'start', '--title', 'Batch clips', '--size', 'quick'],
    ...['--budget', '0', '--gates', gates, '--by', 'user'],
  );
  const added = cli.ok(
    ...['asset', 'add', talk(project), '--licence', 'public-domain', '--source', 'lavfi'],
  );
  return added['asset_id'] as string;
}

/**
 * Writes a batch file into the project's work folder and returns its path.
 */
function batchFile(jobs: unknown[]): string {
  const path = join(project, 'work', 'batch.json');
  writeFileSync(path, JSON.stringify({ jobs }));
  return path;
}

describe('mycs batch', SLOW, () => {
  // Three jobs of a cut and a probe: 16 s on the Ubuntu CI runner, 27 s on macOS and 31 s on
  // Windows, so 60 s.
  it('runs the jobs side by side, chains each job by {N}, and prints them in file order', () => {
    const source = startWithSource();
    const cut = (start: number) => [
      ...['run', 'video.cut', '--source', source],
      ...['--in', String(start), '--out', String(start + 1)],
    ];
    const file = batchFile(
      [1, 2, 3].map((n) => ({
        id: `clip-${n}`,
        steps: [cut(n), ['run', 'video.probe', '--source', '{1}']],
      })),
    );

    const result = cli.ok('batch', file, '--jobs', '2');

    // --jobs caps the machine's limit; it never raises it.
    expect((result['limit'] as { jobs: number }).jobs).toBeLessThanOrEqual(2);
    const jobs = result['jobs'] as {
      id: string;
      status: string;
      steps: { args: string[]; exit: number; result: { asset_id?: string } }[];
    }[];
    expect(jobs.map((job) => [job.id, job.status, job.steps.map((step) => step.exit)])).toEqual([
      ['clip-1', 'done', [0, 0]],
      ['clip-2', 'done', [0, 0]],
      ['clip-3', 'done', [0, 0]],
    ]);
    // The probe of each job measured that job's own cut.
    for (const job of jobs) {
      expect(job.steps[1]?.args.at(-1)).toBe(job.steps[0]?.result.asset_id);
    }
    // Every event went through the log lock: one line each, in time order.
    const events = readEvents(project);
    const times = events.map((event) => event.at);
    expect(times).toEqual([...times].sort());
    expect(events.filter((event) => event.type === 'asset.add')).toHaveLength(1 + 3 + 3);
  }, 60_000);

  it('stops starting jobs after a studio rule refuses a step, and exits 3', () => {
    const source = startWithSource('checkpoints');
    // The final gate asks the user on a Checkpoints run: every take past it is held.
    cli.ok('gate', 'open', 'final', '--title', 'Deliver these clips?');
    const file = batchFile([
      {
        id: 'clip-1',
        steps: [['run', 'video.cut', '--source', source, '--in', '0', '--out', '1']],
      },
      {
        id: 'clip-2',
        steps: [['run', 'video.cut', '--source', source, '--in', '1', '--out', '2']],
      },
    ]);

    const result = cli.json('batch', file, '--jobs', '1');

    expect(result.status).toBe(3);
    expect(result.json).toMatchObject({ refused: true, code: 'gate_open' });
    const jobs = result.json?.['jobs'] as { id: string; status: string }[];
    expect(jobs.map((job) => [job.id, job.status])).toEqual([
      ['clip-1', 'refused'],
      ['clip-2', 'skipped'],
    ]);
  });

  it('refuses a batch file that does not match its shape', () => {
    startWithSource();
    const file = batchFile([{ id: 'clip-1', steps: [['batch', 'other.json']] }]);

    const result = cli.json('batch', file);

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr)).toEqual({
      error: 'job clip-1 runs mycs batch',
      hint: 'a batch step cannot start another batch',
    });
  });
});

describe('mycs bench', SLOW, () => {
  it('measures the asked rows on generated samples and writes the machine profile', () => {
    const result = cli.ok(
      ...['bench', '--rows', 'decode,encode.h264', '--seconds', '1', '--no-pool', '--json'],
    );

    expect(result['profile_file']).toBe(join(home, 'machine-profile.json'));
    const rows = result['rows'] as { id: string; cpu: { seconds: number; device: string } }[];
    expect(rows.map((row) => [row.id, row.cpu.device])).toEqual([
      ['decode', 'software'],
      ['encode.h264', 'libx264'],
    ]);
    expect(rows.every((row) => row.cpu.seconds > 0)).toBe(true);
    expect(result).toMatchObject({ sample_s: 1, pool: null });
    const saved = JSON.parse(readFileSync(join(home, 'machine-profile.json'), 'utf8')) as {
      rows: unknown[];
    };
    expect(saved.rows).toEqual(rows);
  });

  it('names the rows it has when --rows asks for one it does not', () => {
    const result = cli.json('bench', '--rows', 'cut,teleport');

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr)['error']).toBe('no bench row teleport');
  });
});
