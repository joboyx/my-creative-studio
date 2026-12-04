import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const repo = fileURLToPath(new URL('..', import.meta.url));

/**
 * The environment variable that holds the path of the encoder cache this setup made; Playwright
 * passes it on to the test workers.
 */
export const ENCODER_CACHE_ENV = 'MYCS_E2E_ENCODER_CACHE';

/**
 * Tests the video encoders of this machine once for the whole run: `mycs setup` in a home of its
 * own runs the real encoder and decoder tests and keeps them in `cache/video-encoders.json`. The
 * fixtures that run `mycs setup` copy that file into their fresh home (`freshHome`), so their
 * setup reads the cache as a user's second setup does, instead of testing the encoders again in
 * every test. Returns the teardown that removes the home.
 */
export default function globalSetup(): () => void {
  const root = mkdtempSync(join(tmpdir(), 'mycs-e2e-encoders-'));
  const home = join(root, 'home');
  const project = join(root, 'project');
  mkdirSync(home);
  mkdirSync(project);
  const result = spawnSync(join(repo, 'bin', 'mycs'), ['setup', '--yes', '--json'], {
    cwd: project,
    env: { ...process.env, MY_CREATIVE_STUDIO_HOME: home },
    encoding: 'utf8',
  });
  if (result.status !== 0) throw new Error(`mycs setup failed: ${result.stderr}`);
  process.env[ENCODER_CACHE_ENV] = join(home, 'cache', 'video-encoders.json');
  return () => rmSync(root, { recursive: true, force: true });
}
