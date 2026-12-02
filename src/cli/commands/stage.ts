import { Argument, type Command } from 'commander';
import { type Stage, stage } from '../../core/schema/event.js';
import { append, runContext } from '../context.js';
import { example } from '../help.js';
import { printEvent } from '../output.js';

/**
 * Registers `mycs stage <W0..W7>`: the run enters a production stage.
 */
export function register(program: Command): void {
  const command = program
    .command('stage')
    .description('Enter a production stage (W0 brief to W7 wrap)')
    .addArgument(new Argument('<stage>', 'the stage').choices(stage.options))
    .action((name: Stage, _options: unknown, self: Command) => {
      const context = runContext(self);
      const event = append(context, {
        run: context.run,
        by: 'agent',
        type: 'stage.enter',
        data: { stage: name },
      });
      printEvent(event, { stage: name });
    });
  example(command, 'mycs stage W1');
}
