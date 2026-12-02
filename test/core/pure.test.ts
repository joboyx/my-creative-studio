import { builtinModules } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';

const pureEntry = fileURLToPath(new URL('../../src/core/pure.ts', import.meta.url));
const builtins = new Set(builtinModules);

describe('the browser-safe core (src/core/pure.ts)', () => {
  it('bundles for the browser with no Node built-in anywhere in its import graph', async () => {
    const nodeImports: string[] = [];

    const result = await build({
      entryPoints: [pureEntry],
      bundle: true,
      platform: 'browser',
      format: 'esm',
      write: false,
      logLevel: 'silent',
      plugins: [
        {
          name: 'find-node-builtins',
          setup(context) {
            context.onResolve({ filter: /.*/ }, (args) => {
              if (!args.path.startsWith('node:') && !builtins.has(args.path)) return undefined;
              nodeImports.push(`${args.path} from ${args.importer}`);
              return { path: args.path, external: true };
            });
          },
        },
      ],
    });

    expect(result.errors).toEqual([]);
    expect(nodeImports).toEqual([]);
  });
});
