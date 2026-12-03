import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const viewerRoot = fileURLToPath(new URL('.', import.meta.url));

/*
 * Builds the studio page into dist/viewer, beside the CLI bundle. The page server serves it at
 * the root, so asset URLs are absolute and still load under a nested page path. `@/` points at
 * viewer/src (the shadcn/ui convention).
 */
export default defineConfig({
  root: viewerRoot,
  base: '/',
  plugins: [react(), tailwindcss()],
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
    ],
  },
  build: {
    outDir: '../dist/viewer',
    emptyOutDir: true,
    // The page CSP allows only same-origin files, so no asset (small font subsets) is inlined as a data: URL.
    assetsInlineLimit: 0,
  },
});
