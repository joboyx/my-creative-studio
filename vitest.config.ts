import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        // The build id the bundler sets; commands that run in the test process (test/cli/harness.ts)
        // read it too.
        define: { __MYCS_BUILD__: JSON.stringify('test') },
        test: {
          name: 'cli',
          include: ['test/**/*.test.ts'],
          exclude: ['test/perf/**', '**/node_modules/**'],
          // The CLI tests run the built bundle, so build it first; a stale bundle would test old code.
          globalSetup: ['test/global-setup.ts'],
          // No test sees a real provider key (see the file).
          setupFiles: ['test/no-provider-keys.ts'],
        },
      },
      {
        test: {
          name: 'perf',
          // Timed runs of the built CLI, alone after the other tests (`npm test` runs them
          // last), so the other test files do not slow them. They use the current dist/.
          include: ['test/perf/**/*.test.ts', 'viewer/**/*.perf.test.ts'],
          setupFiles: ['test/no-provider-keys.ts'],
        },
      },
      {
        plugins: [react()],
        test: {
          name: 'viewer',
          include: ['viewer/**/*.test.{ts,tsx}'],
          exclude: ['viewer/**/*.perf.test.ts', '**/node_modules/**'],
          environment: 'happy-dom',
        },
      },
    ],
  },
});
