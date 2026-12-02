import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { build as buildViewer } from 'vite';

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));

/*
 * Bundles the CLI into one ESM file. Commander is CommonJS and calls require() for Node
 * built-ins; an ESM bundle has no require, so the banner creates one. Only the version is
 * taken from package.json, so the bundle needs no package.json beside it. resvg-js loads a
 * native binary for the platform, so it stays external and loads from node_modules at run time.
 */
await build({
  entryPoints: ['src/cli/main.ts'],
  outfile: 'dist/mycs.mjs',
  bundle: true,
  external: ['@resvg/resvg-js'],
  platform: 'node',
  target: 'node22',
  format: 'esm',
  define: { __MYCS_VERSION__: JSON.stringify(version) },
  banner: {
    js: [
      '#!/usr/bin/env node',
      "import { createRequire as __mycsCreateRequire } from 'node:module';",
      'const require = __mycsCreateRequire(import.meta.url);',
    ].join('\n'),
  },
  logLevel: 'warning',
});

// The studio page ships beside the CLI bundle, in dist/viewer.
await buildViewer({ configFile: 'viewer/vite.config.ts', logLevel: 'warn' });
