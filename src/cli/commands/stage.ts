import { Argument, type Command } from 'commander';
import { type Stage, stage } from '../../core/schema/event.js';
import { shippedWorkflowDir, workflowWords } from '../../core/workflows.js';
import { append, runContext, runState } from '../context.js';
import { example } from '../help.js';
import { openNotesField } from '../note-list.js';
import { parseNonEmpty, printEvent } from '../output.js';

/**
 * Registers `mycs stage <W0..W7>`: the run enters a production stage. The event takes the plain
 * name of the step, and what the user sees from it, from the workflow of the run.
 */
export function register(program: Command): void {
  const command = program
    .command('stage')
    .description('Enter a production stage (W0 brief to W7 wrap)')
    .addArgument(new Argument('<stage>', 'the stage').choices(stage.options))
    .option(
      '--nothing-to-show <why>',
      'go on although the user can see nothing from the step you leave; the reason shows on the page',
      parseNonEmpty,
    )
    .action((name: Stage, options: { nothingToShow?: string }, self: Command) => {
      const context = runContext(self);
      const { workflow } = runState(context);
      const words = workflowWords({ ...context, shipped: shippedWorkflowDir() }, workflow);
      const reason = options.nothingToShow;
      const event = append(context, {
        run: context.run,
        by: 'agent',
        type: 'stage.enter',
        data: {
          stage: name,
          ...words.steps[name],
          ...(reason === undefined ? {} : { nothing_to_show: reason }),
        },
      });
      // An agent on a job with no gate hears the user's notes here, between two steps.
      printEvent(event, { stage: name, ...openNotesField(runState(context)) });
    });
  example(
    command,
    'mycs stage W1',
    'mycs stage W4 --nothing-to-show "Only the file names changed in this step"',
  );
}
