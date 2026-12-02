import { Argument, type Command } from 'commander';
import { withLogLock } from '../../core/log-lock.js';
import {
  AUTO,
  type Gate,
  GATES,
  NOTES,
  REJECT,
  effectiveGateMode,
} from '../../core/rules/gates.js';
import type { OpenGate } from '../../core/run-state.js';
import type { Author } from '../../core/schema/event.js';
import { append, runContext, runState } from '../context.js';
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

/**
 * The answer of a gate opened with no options.
 */
const APPROVE = 'approve';

function gateArgument(): Argument {
  return new Argument('<gate>', 'the gate').choices(GATES);
}

/**
 * Returns the answers a gate accepts: its options, plus `notes` and `reject`. A gate opened with
 * no options accepts `approve`, `notes` and `reject`.
 */
export function allowedAnswers(open: OpenGate): string[] {
  const options = open.options.length === 0 ? [APPROVE] : open.options;
  return [...new Set([...options, NOTES, REJECT])];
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
      'the answers the user can pick, comma-separated; notes and reject are always allowed',
      'approve,notes',
    )
    .action((gate: Gate, options: OpenOptions, self: Command) => {
      const context = runContext(self);
      const mode = effectiveGateMode(runState(context), gate);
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
    .description('Record the answer at an open gate; --by says who decided')
    .addArgument(gateArgument())
    .argument('<answer>', 'one of the gate options, notes or reject')
    .option('--note <note>', 'a note with the answer')
    .addOption(byOption(true))
    .action((gate: Gate, answer: string, options: ResolveOptions, self: Command) => {
      const context = runContext(self);
      const data =
        options.note === undefined ? { gate, answer } : { gate, answer, note: options.note };
      // The check and the answer are one step: two answers to one gate must not both pass.
      const event = withLogLock(context.projectDir, () => {
        const state = runState(context);
        const waiting = state.openGates.find((g) => g.gate === gate);
        if (waiting === undefined) {
          const others = state.openGates.map((g) => g.gate);
          throw new Refusal(
            'gate_not_open',
            `No ${gate} gate is open${others.length === 0 ? '' : ` (open: ${others.join(', ')})`}; open it first: mycs gate open ${gate} --title <question>, then mycs wait.`,
          );
        }
        const allowed = allowedAnswers(waiting);
        if (!allowed.includes(answer)) {
          throw new Refusal(
            'answer_not_allowed',
            `"${answer}" is not an answer of the ${gate} gate; answer with one of: ${allowed.join(', ')}.`,
          );
        }
        return append(context, { run: context.run, by: options.by, type: 'gate.resolve', data });
      });
      printEvent(event, { gate, answer });
    });
  example(resolve, 'mycs gate resolve concept-and-budget night-drive --by user');
}
