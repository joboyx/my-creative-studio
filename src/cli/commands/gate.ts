import { Argument, type Command } from 'commander';
import { AUTO, type Gate, GATES, effectiveGateMode } from '../../core/rules/gates.js';
import type { Author } from '../../core/schema/event.js';
import { append, runContext, runState } from '../context.js';
import { byOption, example } from '../help.js';
import { printEvent } from '../output.js';

interface OpenOptions {
  title: string;
  detail?: string;
  asset?: string;
  options: string;
  paid?: boolean;
}

interface ResolveOptions {
  note?: string;
  by: Author;
}

function gateArgument(): Argument {
  return new Argument('<gate>', 'the gate').choices(GATES);
}

/**
 * Registers `mycs gate open` and `mycs gate resolve`.
 */
export function register(program: Command): void {
  const group = program
    .command('gate')
    .description('Wait for the user at a gate, or record the answer');
  example(group, 'mycs gate open pilot-take --title "Pilot take for shot 2 is ready" && mycs wait');

  const open = group
    .command('open')
    .description('Ask the user at a gate; an auto gate passes at once')
    .addArgument(gateArgument())
    .requiredOption('--title <title>', 'the question the user sees')
    .option('--detail <detail>', 'more text under the title')
    .option('--asset <id>', 'the asset the gate is about (as_...)')
    .option(
      '--options <answers>',
      'the answers the user can pick, comma-separated',
      'approve,notes',
    )
    .option('--paid', 'the run makes paid generation calls (Checkpoints then asks at storyboard)')
    .action((gate: Gate, options: OpenOptions, self: Command) => {
      const context = runContext(self);
      const mode = effectiveGateMode(runState(context), gate, {
        paidGeneration: options.paid === true,
      });
      if (mode === 'auto') {
        const event = append(context, {
          run: context.run,
          by: 'studio',
          type: 'gate.resolve',
          data: { gate, answer: AUTO },
        });
        printEvent(event, { waiting: false, mode, gate });
        return;
      }
      const event = append(context, {
        run: context.run,
        by: 'agent',
        type: 'gate.open',
        data: {
          gate,
          title: options.title,
          options: options.options
            .split(',')
            .map((answer) => answer.trim())
            .filter(Boolean),
          ...(options.detail === undefined ? {} : { detail: options.detail }),
          ...(options.asset === undefined ? {} : { asset: options.asset }),
        },
      });
      printEvent(event, { waiting: true, mode, gate });
    });
  example(
    open,
    'mycs gate open concept-and-budget --title "Pick a concept and approve $20" --options night-drive,city-lights,notes',
  );

  const resolve = group
    .command('resolve')
    .description('Record the answer at a gate')
    .addArgument(gateArgument())
    .argument('<answer>', 'approve, notes, reject, or the picked option')
    .option('--note <note>', 'a note with the answer')
    .addOption(byOption())
    .action((gate: Gate, answer: string, options: ResolveOptions, self: Command) => {
      const context = runContext(self);
      const data =
        options.note === undefined ? { gate, answer } : { gate, answer, note: options.note };
      const event = append(context, {
        run: context.run,
        by: options.by,
        type: 'gate.resolve',
        data,
      });
      printEvent(event, { gate, answer });
    });
  example(resolve, 'mycs gate resolve concept-and-budget night-drive --by user');
}
