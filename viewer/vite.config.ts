import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const viewerRoot = fileURLToPath(new URL('.', import.meta.url));

/*
 * Builds the studio page into dist/viewer, beside the CLI bundle. The base is relative so the
 * page server can serve it from any path. `@/` points at viewer/src (the shadcn/ui convention).
 */
export default defineConfig({
  root: viewerRoot,
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  build: {
    outDir: '../dist/viewer',
    emptyOutDir: true,
  },
});
