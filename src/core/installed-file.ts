import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Finds a file that ships with my-creative-studio, such as `schemas/settings.schema.json` or
 * `python/transcribe.py`: the first `<relativePath>` in the folder of `moduleUrl` or a folder
 * above it. Pass `import.meta.url`: the bundle sits in `dist/` (the test bundle in `dist/test/`),
 * the source in `src/…`, and Node gives the real path, so a symlinked launcher or a global
 * install finds it too; the working folder plays no part. Throws when there is none, which means
 * a broken install.
 */
export function findInstalledFile(moduleUrl: string, relativePath: string): string {
  const start = dirname(fileURLToPath(moduleUrl));
  let dir = start;
  for (;;) {
    const candidate = join(dir, relativePath);
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) {
      throw new Error(`${relativePath} was not found above ${start}: reinstall my-creative-studio`);
    }
    dir = parent;
  }
}
