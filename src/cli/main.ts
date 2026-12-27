import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';
import { HOOK_MODE, runHookJob } from '../core/hooks/index.js';
import { reportError } from './output.js';
import { buildProgram } from './program.js';

// Node gives up on an address of a host after 250 ms, so a healthy server on another continent
// fails with "fetch failed". This leaves time for a slow handshake.
setDefaultAutoSelectFamilyAttemptTimeout(2_500);

const [, , mode, jobFile] = process.argv;

// The hidden hook mode (`mycs __hook <job file>`) runs one event hook; startHooks starts it.
if (mode === HOOK_MODE && jobFile !== undefined) {
  await runHookJob(jobFile);
} else {
  const program = buildProgram();
  try {
    await program.parseAsync(process.argv);
  } catch (error) {
    process.exitCode = reportError(error, program, process.argv.slice(2));
  }
}
