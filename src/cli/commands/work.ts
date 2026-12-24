import { type Command, Option } from 'commander';
import { endHandWork, startHandWork } from '../../core/actions/work.js';
import { runContext, unwrap } from '../context.js';
import { example } from '../help.js';
import { parseNonEmpty, printEvent } from '../output.js';

/**
 * Registers `mycs work start` and `mycs work end`: the work the agent does by hand, which the
 * studio page shows as going on. A tool run records its own.
 */
export function register(program: Command): void {
  const group = program
    .command('work')
    .description('Say on the studio page what you work on by hand; a tool run says it by itself');
  example(group, 'mycs work start "Writing the hooks" --part clip-01');

  const start = group
    .command('start')
    .description('Start a piece of work done by hand; prints its id')
    .argument('<words>', 'what you do, in a few plain words for the user', parseNonEmpty)
    .option('--part <id>', 'the deliverable or slot it is for', parseNonEmpty)
    .action((title: string, options: { part?: string }, self: Command) => {
      const context = runContext(self);
      const event = unwrap(startHandWork(context, { run: context.run, title, ...options }));
      printEvent(event, { work: event.data.work });
    });
  example(start, 'mycs work start "Writing the hooks" --part clip-01');

  const end = group
    .command('end')
    .description('End a piece of work: done, or failed or dropped')
    .argument('<work>', 'the work id (wk_...) that mycs work start printed')
    .addOption(new Option('--failed', 'it did not work out').conflicts('dropped'))
    .option('--dropped', 'you gave it up, with nothing wrong')
    .option('--why <reason>', 'the reason, in a few plain words', parseNonEmpty)
    .action(
      (
        work: string,
        options: { failed?: boolean; dropped?: boolean; why?: string },
        self: Command,
      ) => {
        const context = runContext(self);
        const outcome = options.failed ? 'failed' : options.dropped ? 'dropped' : 'done';
        const event = unwrap(
          endHandWork(context, {
            run: context.run,
            work,
            outcome,
            ...(options.why === undefined ? {} : { reason: options.why }),
          }),
        );
        printEvent(event, { work, outcome });
      },
    );
  example(
    end,
    'mycs work end wk_01JD0000000000000000000000',
    'mycs work end wk_01JD0000000000000000000000 --dropped --why "The user picked another hook"',
  );
}
