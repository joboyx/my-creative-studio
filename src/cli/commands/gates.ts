import { type Command, Option } from 'commander';
import { GATES } from '../../core/rules/gates.js';
import {
  type Author,
  type EventDataOf,
  type GateMode,
  type GatePreset,
  gateMode,
  gatePreset,
} from '../../core/schema/event.js';
import { append, runContext } from '../context.js';
import { byOption, example } from '../help.js';
import { CliError, printEvent } from '../output.js';

interface SetOptions {
  preset?: GatePreset;
  gate?: string;
  mode?: GateMode;
  by: Author;
}

/**
 * Registers `mycs gates set`: changes the autonomy preset, or the mode of one gate.
 */
export function register(program: Command): void {
  const group = program.command('gates').description('Change which gates ask the user');
  example(group, 'mycs gates set --preset autopilot --by user');

  const set = group
    .command('set')
    .description('Set the preset over all gates, or one gate to ask or auto (the user decides)')
    .addOption(
      new Option(
        '--preset <preset>',
        'the preset over all gates; checkpoints asks at no gate while the budget is $0',
      ).choices(gatePreset.options),
    )
    .addOption(new Option('--gate <gate>', 'one gate').choices(GATES))
    .addOption(new Option('--mode <mode>', 'the mode of --gate').choices(gateMode.options))
    .addOption(byOption(true))
    .action((options: SetOptions, self: Command) => {
      const { preset, gate, mode } = options;
      let data: EventDataOf<'gates.set'>;
      if (preset !== undefined && gate === undefined && mode === undefined) data = { preset };
      else if (preset === undefined && gate !== undefined && mode !== undefined)
        data = { gate, mode };
      else {
        throw new CliError(
          'pass either --preset, or --gate with --mode',
          'for example mycs gates set --preset steer --by user, or mycs gates set --gate final --mode ask --by user',
        );
      }
      const context = runContext(self);
      const event = append(context, { run: context.run, by: options.by, type: 'gates.set', data });
      printEvent(event, data);
    });
  example(
    set,
    'mycs gates set --preset steer --by user',
    'mycs gates set --gate pilot-take --mode ask --by user',
  );
}
