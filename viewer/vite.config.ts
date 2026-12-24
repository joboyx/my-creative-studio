import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { type Plugin, defineConfig } from 'vite';

const viewerRoot = fileURLToPath(new URL('.', import.meta.url));

/*
 * Every zod schema carries the code that writes it as JSON Schema. The page only reads data with
 * its schemas (the CLI build writes `schemas/`), so its build keeps the names of that code and
 * leaves out what they do. The build stops when a new zod keeps that code elsewhere: the page would
 * grow with no other sign.
 */
const JSON_SCHEMA_FILES = ['to-json-schema.js', 'json-schema-processors.js'];
const stubbed = new Set<string>();
const noJsonSchema: Plugin = {
  name: 'no-json-schema',
  apply: 'build',
  transform(code, id) {
    const file = JSON_SCHEMA_FILES.find((name) => id.endsWith(`/zod/v4/core/${name}`));
    if (file === undefined) return null;
    stubbed.add(file);
    const names = [...code.matchAll(/^export (?:const|function) (\w+)/gm)].map((match) => match[1]);
    return {
      code: names.map((name) => `export const ${name} = () => undefined;`).join('\n'),
      map: null,
    };
  },
  buildEnd(error) {
    const missed = JSON_SCHEMA_FILES.filter((name) => !stubbed.has(name));
    if (error === undefined && missed.length > 0) {
      this.error(`zod/v4/core has no ${missed.join(' or ')} any more: update noJsonSchema`);
    }
  },
};

/*
 * Builds the studio page into dist/viewer, beside the CLI bundle. The page server serves it at
 * the root, so asset URLs are absolute and still load under a nested page path. `@/` points at
 * viewer/src (the shadcn/ui convention).
 */
export default defineConfig({
  root: viewerRoot,
  base: '/',
  plugins: [react(), tailwindcss(), noJsonSchema],
  resolve: {
    alias: [
      { find: '@', replacement: fileURLToPath(new URL('./src', import.meta.url)) },
      /*
       * The 3D view (model-viewer) imports three.js's meshopt decoder, which compiles WebAssembly
       * on load: the page CSP refuses that, so the page builds with a stand-in that has no
       * decoder (src/review/meshopt-stub.ts).
       */
      {
        find: /^three\/examples\/jsm\/libs\/meshopt_decoder\.module\.js$/,
        replacement: fileURLToPath(new URL('./src/review/meshopt-stub.ts', import.meta.url)),
      },
      /*
       * remark-gfm brings the Markdown writer along with the reader; the page only reads, so it
       * builds with a stand-in and saves the script (src/shell/markdown-writer-stub.ts).
       */
      {
        find: /^mdast-util-to-markdown$/,
        replacement: fileURLToPath(new URL('./src/shell/markdown-writer-stub.ts', import.meta.url)),
      },
    ],
  },
  build: {
    outDir: '../dist/viewer',
    emptyOutDir: true,
    // The page CSP allows only same-origin files, so no asset (small font subsets) is inlined as a data: URL.
    assetsInlineLimit: 0,
    /*
     * The page imports core code through one entry (src/core/pure.ts). A core module only declares
     * things, so one the page uses nothing of (most file schemas) stays out of the script.
     */
    rolldownOptions: {
      treeshake: { moduleSideEffects: (id) => !/[\\/]src[\\/]core[\\/]/.test(id) },
    },
  },
});
