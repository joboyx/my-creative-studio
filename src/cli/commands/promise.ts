import type { Command } from 'commander';
import { append, runContext, runState } from '../context.js';
import { example } from '../help.js';
import { parsePositive, printEvent } from '../output.js';

interface LockOptions {
  provider: string;
  model: string;
  length: number;
  format: string;
  motion: string;
}

/**
 * Registers `mycs promise lock`: fixes the promise at W1. A later lock that changes any field is
 * a swap, which re-opens the concept and budget gate; its output then adds
 * `"swap": true, "needs": "concept-and-budget"`.
 */
export function register(program: Command): void {
  const group = program.command('promise').description('Lock the promise of the run');
  example(
    group,
    'mycs promise lock --provider example --model video-1 --length 30 --format 9:16 --motion "live action"',
  );

  const lock = group
    .command('lock')
    .description('Lock provider, model, length, format and motion (a change later is a swap)')
    .requiredOption('--provider <provider>', 'the generation provider')
    .requiredOption('--model <model>', 'the model id')
    .requiredOption('--length <seconds>', 'the length in seconds', parsePositive)
    .requiredOption('--format <format>', 'the format, for example 9:16')
    .requiredOption('--motion <motion>', 'the motion, for example "live action"')
    .action((options: LockOptions, self: Command) => {
      const context = runContext(self);
      const event = append(context, {
        run: context.run,
        by: 'agent',
        type: 'promise.lock',
        data: {
          provider: options.provider,
          model: options.model,
          length_s: options.length,
          format: options.format,
          motion: options.motion,
        },
      });
      // A swap re-opens the concept and budget: the output says which gate to pass again.
      const after = runState(context);
      const swap = after.lastSwapIndex !== null && after.lastSwapIndex === after.lastIndex;
      printEvent(event, swap ? { swap: true, needs: 'concept-and-budget' } : {});
    });
  example(
    lock,
    'mycs promise lock --provider example --model video-1 --length 30 --format 9:16 --motion "live action"',
  );
}
