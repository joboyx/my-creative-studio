import type { Command } from 'commander';
import { append, runContext, runState } from '../context.js';
import { example } from '../help.js';
import { CliError, parseNonEmpty, printEvent } from '../output.js';

interface ShowOptions {
  text?: string;
  part?: string;
  title?: string;
}

/**
 * Registers `mycs show`: an early result for the user to see on the studio page, a file of the
 * run or a short text. It makes no take, version or pick.
 */
export function register(program: Command): void {
  const command = program
    .command('show')
    .description('Show the user an early result on the studio page: a file of the run, or a text')
    .argument('[asset_id]', 'the asset to show (as_...)')
    .option('--text <words>', 'a short text to show, in place of an asset', parseNonEmpty)
    .option('--part <id>', 'the deliverable or slot it is for', parseNonEmpty)
    .option('--title <words>', 'what it is, in a few plain words', parseNonEmpty)
    .action((asset: string | undefined, options: ShowOptions, self: Command) => {
      const context = runContext(self);
      const { text, ...about } = options;
      if ((asset === undefined) === (text === undefined)) {
        throw new CliError(
          'mycs show takes one result: an asset or a text',
          'use mycs show <asset_id>, or mycs show --text <words>',
        );
      }
      if (asset !== undefined && runState(context).assets[asset] === undefined) {
        throw new CliError(
          `asset "${asset}" is not in run ${context.run}`,
          'use an asset_id that mycs asset add or mycs run <tool> printed in this run',
        );
      }
      const data = asset === undefined ? { text: text!, ...about } : { asset, ...about };
      const event = append(context, { run: context.run, by: 'agent', type: 'output.show', data });
      printEvent(event, asset === undefined ? {} : { asset });
    });
  example(
    command,
    'mycs show as_01JD0000000000000000000000 --part clip-01 --title "First look, no captions yet"',
    'mycs show --text "Hook: nobody tells you this about bread" --part clip-01',
  );
}
