import type { Command } from 'commander';
import { append, runContext } from '../context.js';
import { example } from '../help.js';
import { printEvent } from '../output.js';

/**
 * Registers `mycs say <text>`: a line from the agent in the run feed.
 */
export function register(program: Command): void {
  const command = program
    .command('say')
    .description('Write a line to the run feed')
    .argument('<text>', 'what to tell the user')
    .option('--why <reason>', 'the reason, shown under the line')
    .action((text: string, options: { why?: string }, self: Command) => {
      const context = runContext(self);
      const data = options.why === undefined ? { text } : { text, why: options.why };
      const event = append(context, { run: context.run, by: 'agent', type: 'say', data });
      printEvent(event);
    });
  example(command, 'mycs say "Two concepts are ready" --why "The brief is approved"');
}
