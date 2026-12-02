import type { Command } from 'commander';
import type { Author } from '../../core/schema/event.js';
import { append, runContext } from '../context.js';
import { byOption, example } from '../help.js';
import { Refusal, parseUsd, printEvent } from '../output.js';

/**
 * Registers `mycs budget set <usd> --by user`: a new budget for the run, a user decision. The
 * latest budget is the run's budget.
 */
export function register(program: Command): void {
  const group = program.command('budget').description("Change the run's budget");
  example(group, 'mycs budget set 30 --by user');

  const set = group
    .command('set')
    .description('Set a new budget for the run (the user decides; --by says who)')
    .argument('<usd>', 'the new budget in US dollars', parseUsd)
    .addOption(byOption(true))
    .action((usd: number, options: { by: Author }, self: Command) => {
      // The budget caps what the agent may spend, so the agent cannot raise it for itself.
      if (options.by !== 'user') {
        throw new Refusal(
          'needs_user',
          'Only the user can change the budget: ask the user, then run mycs budget set <usd> --by user.',
        );
      }
      const context = runContext(self);
      const event = append(context, {
        run: context.run,
        by: options.by,
        type: 'budget.set',
        data: { usd },
      });
      printEvent(event, { budget_usd: usd });
    });
  example(set, 'mycs budget set 30 --by user');
}
