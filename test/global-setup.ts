import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundleCli } from '../scripts/cli-bundle.mjs';

/**
 * Builds dist/mycs.mjs once before the test run, so the CLI tests always run the current source.
 * It also builds dist/test/mycs.mjs: the same CLI with a fake tool registered (see
 * test/fixtures/fake-tool/), so the tool runtime can be tested through a bundle while the bundle
 * users run has no fake tool in it.
 */
export default async function setup(): Promise<void> {
  const repoRoot = fileURLToPath(new URL('..', import.meta.url));
  // Vitest sets NODE_ENV=test, which would make Vite build the page with the React development
  // build; the page tests (npm run test:e2e, after npm run check in CI) serve this build.
  execFileSync(process.execPath, ['scripts/build.mjs'], {
    cwd: repoRoot,
    stdio: 'inherit',
    env: { ...process.env, NODE_ENV: 'production' },
  });
  const at = (path: string) => join(repoRoot, path);
  await bundleCli({
    entry: at('test/fixtures/fake-tool/main.ts'),
    outfile: at('dist/test/mycs.mjs'),
    toolDirs: [at('data/tools'), at('test/fixtures/fake-tool')],
  });
  // The help of every command of the CLI users run, from one process (test/skill-docs.test.ts).
  await bundleCli({
    entry: at('test/fixtures/help-dump/main.ts'),
    outfile: at('dist/test/help.mjs'),
    toolDirs: [at('data/tools')],
  });
}
