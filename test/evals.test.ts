import { spawnSync } from 'node:child_process';
import { cpSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cliRunner } from './cli/bundle.js';
import { SLOW } from './slow.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

/*
 * The eval checker (evals/<job>/check.sh) on a run of the clip-test-pattern job made here with
 * the CLI, as an agent that relays the user's standing answer would make it. The source comes
 * from the job's own fetch.sh (ffmpeg lavfi), so nothing is downloaded. The run is made once;
 * each test checks its own copy.
 */

const evals = fileURLToPath(new URL('../evals/', import.meta.url));
let delivered: string;
let project: string;
let home: string;

const cli = cliRunner({ project: () => project, home: () => home });

function checkJob(job: string): { status: number | null; stdout: string } {
  const result = spawnSync('bash', [join(evals, job, 'check.sh'), project], { encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout };
}

/*
 * Runs the job up to the delivered clip in `project`: the final gate answered by the user, one
 * clip delivered to Reels. The run does not end yet.
 */
function deliverOneClip(): void {
  cli.ok('init');
  const fetched = spawnSync('bash', [join(evals, 'clip-test-pattern', 'fetch.sh'), 'sources'], {
    cwd: project,
    encoding: 'utf8',
  });
  expect(fetched.status, fetched.stderr).toBe(0);
  cli.ok(
    'run',
    'start',
    '--title',
    'Pattern clip',
    '--size',
    'quick',
    '--budget',
    '0',
    '--by',
    'user',
  );
  const source = cli.ok(
    'asset',
    'add',
    'sources/pattern.mp4',
    '--licence',
    'own',
    '--source',
    'made by me',
  )['asset_id'] as string;
  const clip = cli.ok(
    'run',
    'video.cut',
    '--source',
    source,
    '--in',
    '2',
    '--out',
    '10',
    '--slot',
    'clip-1',
  )['asset_id'] as string;
  cli.ok('version', 'add', 'clip-1', '--asset', clip);
  expect(cli.ok('gate', 'open', 'final', '--title', 'Deliver clip-1 to Reels?')).toMatchObject({
    waiting: true,
  });
  cli.ok('gate', 'resolve', 'final', 'approve', '--by', 'user');
  cli.ok(
    'run',
    'deliver.platform',
    '--source',
    clip,
    '--platform',
    'reels',
    '--deliverable',
    'clip-1',
  );
}

beforeAll(() => {
  home = makeTempDir('mycs-home-');
  project = delivered = makeTempDir('mycs-eval-run-');
  deliverOneClip();
}, 60_000);

afterAll(() => {
  removeTempDir(delivered);
  removeTempDir(home);
});

beforeEach(() => {
  project = makeTempDir('mycs-eval-');
  cpSync(delivered, project, { recursive: true });
});

afterEach(() => {
  removeTempDir(project);
});

describe('the eval checker', SLOW, () => {
  it('passes a finished run that delivered the clip', () => {
    cli.ok('end');
    const result = checkJob('clip-test-pattern');
    expect(result.stdout).toContain('✓ 1 clip(s) delivered to reels (need 1)');
    expect(result.stdout).toContain('✓ gate final was answered by the user (approve by user)');
    expect(result.stdout).toMatch(
      /✓ deliver\/reels\/clip-1\.mp4 lasts 8\.0 s \(reels limit 180 s\)/,
    );
    expect(result).toMatchObject({ status: 0, stdout: expect.stringMatching(/PASS\n$/) });
  });

  it('fails a run that did not end', () => {
    const result = checkJob('clip-test-pattern');
    expect(result.stdout).toContain('✗ the run ended (mycs end)');
    expect(result.status).toBe(1);
  });

  it('fails when a delivered file is missing', () => {
    cli.ok('end');
    rmSync(join(project, 'deliver', 'reels', 'clip-1.mp4'));
    const result = checkJob('clip-test-pattern');
    expect(result.stdout).toContain('✗ deliver/reels/clip-1.mp4 exists');
    expect(result.status).toBe(1);
  });

  it('fails the long-talk job on a run with no captions and too few clips', () => {
    cli.ok('end');
    const result = checkJob('clips-long-talk');
    expect(result.stdout).toContain('✗ 0 clip(s) delivered to shorts (need 3)');
    expect(result.stdout).toContain(
      '✗ deliver/reels/clip-1.mp4 has burned captions (no captions.burn version)',
    );
    expect(result.status).toBe(1);
  });
});
