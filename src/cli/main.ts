import { Command } from 'commander';
import { HOOK_MODE, runHookJob } from '../core/hooks/index.js';

/**
 * The package.json version. scripts/build.mjs replaces it with a string literal at build time.
 */
declare const __MYCS_VERSION__: string;

const [, , mode, jobFile] = process.argv;

// The hidden hook mode (`mycs __hook <job file>`) runs one event hook; startHooks starts it.
if (mode === HOOK_MODE && jobFile !== undefined) {
  await runHookJob(jobFile);
} else {
  const program = new Command('mycs')
    .description(
      'my-creative-studio: run a creative job the way a studio runs one, from brief to delivery.',
    )
    .version(__MYCS_VERSION__);

  await program.parseAsync(process.argv);
}
