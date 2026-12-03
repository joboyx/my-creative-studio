import { Command } from 'commander';
import { HOOK_MODE, runHookJob } from '../core/hooks/index.js';
import { register as registerBatch } from './commands/batch.js';
import { register as registerBench } from './commands/bench.js';
import { register as registerBudget } from './commands/budget.js';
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
import { register as registerServe } from './commands/serve.js';
import { register as registerShare } from './commands/share.js';
import { register as registerSnapshot } from './commands/snapshot.js';
import { register as registerSpend } from './commands/spend.js';
import { register as registerStage } from './commands/stage.js';
import { register as registerWait } from './commands/wait.js';
import { register as registerAsset } from './commands/asset.js';
import { register as registerCheck } from './commands/check.js';
import { register as registerTools, registerToolRuns } from './commands/tools.js';
import { register as registerVersion } from './commands/version.js';
import { register as registerNote } from './commands/note.js';
import { register as registerModels } from './commands/models.js';
import { register as registerCraft } from './commands/craft.js';
import { register as registerWorkflow } from './commands/workflow.js';
import { register as registerMotion } from './commands/motion.js';
import { register as registerWrap } from './commands/wrap.js';
import { register as registerLearn } from './commands/learn.js';
import { register as registerLibrary } from './commands/library.js';
import { register as registerExport } from './commands/export.js';
import { register as registerUpload } from './commands/upload.js';
import { pairTools } from '../core/tools/runtime.js';
import { TOOL_QUOTES, TOOL_RUNS } from '../tools/index.js';
import { addGlobalOptions } from './context.js';
import { FLOW_HELP, flatHelp } from './help.js';
import { reportError } from './output.js';

/**
 * The package.json version. scripts/build.mjs replaces it with a string literal at build time.
 */
declare const __MYCS_VERSION__: string;

/**
 * The tool registry entries (`data/tools/*.json`). scripts/cli-bundle.mjs compiles them in at
 * build time.
 */
declare const __MYCS_TOOLS__: unknown[];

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
          'Output: a command that writes, and every --json read (status, doctor, setup), prints ' +
          'one JSON line on stdout. Exit codes: 0 done; 1 error, with {"error","hint"} on stderr ' +
          '(doctor and setup also exit 1 when a required tool is missing); 3 refused by a studio ' +
          'rule, with {"refused":true,"code","message"} on stdout.',
      )
      .version(__MYCS_VERSION__),
  )
    .addHelpText('after', FLOW_HELP)
    .configureHelp(flatHelp)
    // Errors and the help that commander prints for a bare group become one JSON line in
    // reportError; requested help (--help) goes to stdout and stays.
    .configureOutput({ outputError: () => {}, writeErr: () => {} })
    .exitOverride();

  const tools = pairTools(__MYCS_TOOLS__, TOOL_RUNS, TOOL_QUOTES);
  registerInit(program);
  registerToolRuns(registerRun(program), tools);
  registerBatch(program);
  registerStage(program);
  registerSay(program);
  registerDoc(program);
  registerControl(program);
  registerPromise(program);
  registerGates(program);
  registerGate(program);
  registerWait(program);
  registerSpend(program);
  registerBudget(program);
  registerAsset(program);
  registerCheck(program);
  registerVersion(program);
  registerNote(program);
  registerMotion(program);
  registerExport(program);
  registerUpload(program);
  registerTools(program, tools);
  registerModels(program);
  registerCraft(program);
  registerLearn(program);
  registerWorkflow(program, tools);
  registerWrap(program);
  registerLibrary(program);
  registerStatus(program);
  const entries = tools.map((tool) => tool.entry);
  registerDoctor(program, { tools: entries });
  registerBench(program);
  registerSetup(program, { tools: entries });
  registerServe(program);
  registerSnapshot(program);
  registerShare(program);

  try {
    await program.parseAsync(process.argv);
  } catch (error) {
    process.exitCode = reportError(error, program, process.argv.slice(2));
  }
}
