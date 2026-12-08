import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
  {
    ignores: [
      'dist/',
      'coverage/',
      'playwright-report/',
      'test-results/',
      // Written by the Claude Code engine when it loads a mod.
      'plugins/*/.claude-plugin/types/',
    ],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    ignores: ['viewer/src/**'],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    // The studio page runs in the browser, with no Node globals; its Vite config runs in Node.
    files: ['viewer/src/**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat.recommended, reactRefresh.configs.vite],
    languageOptions: {
      globals: globals.browser,
    },
  },
);
