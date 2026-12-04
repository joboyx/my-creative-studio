import { Argument, type Command } from 'commander';
import { resolveGate } from '../../core/actions/gate.js';
import { checkReview, gateOptions } from '../../core/rules/delivery.js';
import { AUTO, type Gate, GATES, effectiveGateMode } from '../../core/rules/gates.js';
import type { Author } from '../../core/schema/event.js';
import { checkFinalFiles } from '../../core/tools/assets.js';
import { append, runContext, runState, unwrap } from '../context.js';
import { byOption, example } from '../help.js';
import { Refusal, printEvent } from '../output.js';

interface OpenOptions {
  title: string;
  detail?: string;
  asset?: string;
  options: string;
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
    .description(
      'Ask the user at a gate; an auto gate passes at once. The final gate of a standard or full run needs a reviewed check first',
    )
    .addArgument(gateArgument())
    .requiredOption('--title <title>', 'the question the user sees')
    .option('--detail <detail>', 'more text under the title')
    .option('--asset <id>', 'the asset the gate is about (as_...)')
    .option(
      '--options <answers>',
      'the answers the user can pick, comma-separated; notes and reject are always allowed',
      'approve,notes',
    )
    .action((gate: Gate, options: OpenOptions, self: Command) => {
      const context = runContext(self);
      const state = runState(context);
      if (gate === 'final') {
        const review = checkReview(state, 'final-gate');
        if (!review.ok) throw new Refusal(review.code, review.message);
        // The user is asked about the files the run recorded, never other bytes under their names.
        const files = checkFinalFiles(context.projectDir, state);
        if (files !== null) throw new Refusal(files.code, files.message);
      }
      const mode = effectiveGateMode(state, gate);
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
          options: gateOptions(
            state,
            gate,
            options.options
              .split(',')
              .map((answer) => answer.trim())
              .filter(Boolean),
          ),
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
    .description('Record the answer at an open gate; --by says who decided')
    .addArgument(gateArgument())
    .argument('<answer>', 'one of the gate options, notes or reject')
    .option('--note <note>', 'a note with the answer')
    .addOption(byOption(true))
    .action((gate: Gate, answer: string, options: ResolveOptions, self: Command) => {
      const context = runContext(self);
      const event = unwrap(
        resolveGate(context, {
          run: context.run,
          gate,
          answer,
          note: options.note,
          by: options.by,
          via: 'cli',
        }),
      );
      printEvent(event, { gate, answer });
    });
  example(resolve, 'mycs gate resolve concept-and-budget night-drive --by user');
}
