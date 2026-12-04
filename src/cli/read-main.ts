import { answerRead } from './read-fast.js';

/**
 * The build of the CLI, set by the bundler (see src/cli/commands/status.ts).
 */
declare const __MYCS_BUILD__: string;

/**
 * The entry of the small read bundle (dist/mycs-read.mjs): answers a plain read-only list call
 * and returns true, or returns false so dist/mycs.mjs loads the full CLI.
 */
export function answer(args: readonly string[]): boolean {
  return answerRead(args, __MYCS_BUILD__);
}
