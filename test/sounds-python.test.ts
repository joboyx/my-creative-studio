import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SLOW } from './slow.js';

/*
 * The unit tests of the sound finder (python/tests/test_sounds.py: ranking, region, rights, a
 * source that is down), run in Python through uv. They reach no network.
 */

const tests = join(
  fileURLToPath(new URL('..', import.meta.url)),
  'python',
  'tests',
  'test_sounds.py',
);
const hasUv = spawnSync('uv', ['--version'], { stdio: 'ignore' }).status === 0;

describe.skipIf(!hasUv)('python/sounds.py (needs uv)', SLOW, () => {
  it('passes its Python tests', () => {
    const python = ['run', '--no-project', '--python', '3.12', 'python', '-B', '-X', 'utf8'];
    const result = spawnSync('uv', [...python, tests], { encoding: 'utf8' });

    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toMatch(/Ran [1-9]\d* tests/);
  });
});
