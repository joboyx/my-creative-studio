import { Command } from 'commander';
import { HOOK_MODE, runHookJob } from '../core/hooks/index.js';
import { register as registerControl } from './commands/control.js';
import { registerDoctor } from './commands/doctor.js';
import { registerSetup } from './commands/setup.js';
import { registerStatus } from './commands/status.js';
import { register as registerDoc } from './commands/doc.js';
import { register as registerGate } from './commands/gate.js';
import { register as registerGates } from './commands/gates.js';
import { register as registerInit } from './commands/init.js';
import { register as registerPromise } from './commands/promise.js';
import { register as registerRun } from './commands/run.js';
import { register as registerSay } from './commands/say.js';
import { register as registerSpend } from './commands/spend.js';
import { register as registerStage } from './commands/stage.js';
import { register as registerWait } from './commands/wait.js';
import { addGlobalOptions } from './context.js';
import { flatHelp } from './help.js';
import { reportError } from './output.js';

/**
 * The package.json version. scripts/build.mjs replaces it with a string literal at build time.
 */
declare const __MYCS_VERSION__: string;

const [, , mode, jobFile] = process.argv;

// The hidden hook mode (`mycs __hook <job file>`) runs one event hook; startHooks starts it.
if (mode === HOOK_MODE && jobFile !== undefined) {
  await runHookJob(jobFile);
} else {
  // Output, help and exit settings come before the commands: each command copies them.
  const program = addGlobalOptions(
    new Command('mycs')
      .description(
        'my-creative-studio: run a creative job the way a studio runs one, from brief to delivery.\n' +
          'Commands that write print one JSON object on stdout. Exit codes: 0 done, 1 error ' +
          '({"error","hint"} on stderr), 3 refused by a studio rule ({"refused":true,"code","message"}).',
      )
      .version(__MYCS_VERSION__),
  )
    .configureHelp(flatHelp)
    // Errors and the help that commander prints for a bare group become one JSON line in
    // reportError; requested help (--help) goes to stdout and stays.
    .configureOutput({ outputError: () => {}, writeErr: () => {} })
    .exitOverride();

  registerInit(program);
  registerRun(program);
  registerStage(program);
  registerSay(program);
  registerDoc(program);
  registerControl(program);
  registerPromise(program);
  registerGates(program);
  registerGate(program);
  registerWait(program);
  registerSpend(program);
  registerStatus(program);
  registerDoctor(program);
  registerSetup(program);

  try {
    await program.parseAsync(process.argv);
  } catch (error) {
    process.exitCode = reportError(error, program, process.argv.slice(2));
  }
}
