import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';

/**
 * Reads every tool registry entry (`*.json`) in the given folders, in file name order.
 */
export function readToolEntries(dirs) {
  return dirs.flatMap((dir) =>
    readdirSync(dir)
      .filter((name) => name.endsWith('.json'))
      .sort()
      .map((name) => JSON.parse(readFileSync(join(dir, name), 'utf8'))),
  );
}

/**
 * Bundles the CLI into one ESM file. Commander is CommonJS and calls require() for Node
 * built-ins; an ESM bundle has no require, so the banner creates one. The version and the tool
 * registry entries of `toolDirs` are compiled in, so the bundle needs no package.json or data
 * folder beside it. resvg-js loads a native binary for the platform, so it stays external and
 * loads from node_modules at run time.
 */
export async function bundleCli({ entry, outfile, toolDirs }) {
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  await build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    external: ['@resvg/resvg-js'],
    platform: 'node',
    target: 'node22',
    format: 'esm',
    define: {
      __MYCS_VERSION__: JSON.stringify(version),
      __MYCS_TOOLS__: JSON.stringify(readToolEntries(toolDirs)),
    },
    banner: {
      js: [
        '#!/usr/bin/env node',
        "import { createRequire as __mycsCreateRequire } from 'node:module';",
        'const require = __mycsCreateRequire(import.meta.url);',
      ].join('\n'),
    },
    logLevel: 'warning',
  });
}
