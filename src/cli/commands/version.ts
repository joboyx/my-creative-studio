import type { Command } from 'commander';
import { DELIVERABLE_NAME, addVersion } from '../../core/versions.js';
import { runContext, unwrap } from '../context.js';
import { example } from '../help.js';
import { CliError, printEvent } from '../output.js';
import { requireAsset } from './asset.js';

/**
 * Registers `mycs version add`: records an asset as the next version of a deliverable.
 */
export function register(program: Command): void {
  const group = program.command('version').description('Record versions of a deliverable');
  example(group, 'mycs version add clip-1 --asset as_01JD0000000000000000000000');

  const add = group
    .command('add')
    .description(
      'Record an asset as the next version of a deliverable; copies it to renders/<deliverable>/v<N>',
    )
    .argument('<deliverable>', 'the deliverable name: lowercase letters, digits and -')
    .requiredOption('--asset <id>', 'the asset of this version (as_...)')
    .action((deliverable: string, options: { asset: string }, self: Command) => {
      if (!DELIVERABLE_NAME.test(deliverable)) {
        throw new CliError(
          `"${deliverable}" is not a deliverable name`,
          'use lowercase letters, digits and -, such as clip-1',
        );
      }
      const context = runContext(self);
      const asset = requireAsset(context.projectDir, options.asset);
      const { written, version, path } = addVersion(context, {
        run: context.run,
        deliverable,
        asset,
        by: 'agent',
      });
      printEvent(unwrap(written), { deliverable, version, path });
    });
  example(add, 'mycs version add clip-1 --asset as_01JD0000000000000000000000');
}
