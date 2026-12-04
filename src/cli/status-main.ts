import { answerStatus } from './status-fast.js';

/**
 * The build of the CLI, set by the bundler (see src/cli/commands/status.ts).
 */
declare const __MYCS_BUILD__: string;

/**
 * The entry of the small status bundle (dist/mycs-status.mjs): answers a plain `mycs status`
 * call and returns true, or returns false so dist/mycs.mjs loads the full CLI.
 */
export function answer(args: readonly string[]): boolean {
  return answerStatus(args, __MYCS_BUILD__);
}
