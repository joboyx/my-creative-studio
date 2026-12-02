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
  execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: repoRoot, stdio: 'inherit' });
  const at = (path: string) => join(repoRoot, path);
  await bundleCli({
    entry: at('test/fixtures/fake-tool/main.ts'),
    outfile: at('dist/test/mycs.mjs'),
    toolDirs: [at('data/tools'), at('test/fixtures/fake-tool')],
  });
}
