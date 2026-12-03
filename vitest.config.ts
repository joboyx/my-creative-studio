import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'cli',
          include: ['test/**/*.test.ts'],
          // The CLI tests run the built bundle, so build it first; a stale bundle would test old code.
          globalSetup: ['test/global-setup.ts'],
          // No test sees a real provider key (see the file).
          setupFiles: ['test/no-provider-keys.ts'],
          // Most tests start the bundle and ffmpeg as child processes many times; on a busy machine
          // a test that takes 2 s alone passes the 5 s default, so a timeout says nothing about a bug.
          testTimeout: 30_000,
        },
      },
      {
        plugins: [react()],
        test: {
          name: 'viewer',
          include: ['viewer/**/*.test.{ts,tsx}'],
          environment: 'happy-dom',
        },
      },
    ],
  },
});
