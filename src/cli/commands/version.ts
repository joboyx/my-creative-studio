import { constants, copyFileSync, mkdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import type { Command } from 'commander';
import { readEvents } from '../../core/log.js';
import { withLogLock } from '../../core/log-lock.js';
import { isKnownEvent } from '../../core/schema/event.js';
import { append, runContext } from '../context.js';
import { example } from '../help.js';
import { CliError, printEvent } from '../output.js';
import { requireAsset } from './asset.js';

// A deliverable name is also a folder name under renders/ and deliver/.
const DELIVERABLE = /^[a-z0-9][a-z0-9-]*$/;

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
      if (!DELIVERABLE.test(deliverable)) {
        throw new CliError(
          `"${deliverable}" is not a deliverable name`,
          'use lowercase letters, digits and -, such as clip-1',
        );
      }
      const context = runContext(self);
      const record = requireAsset(context.projectDir, options.asset);
      // The lock keeps two parallel adds from taking the same version number.
      const { event, path } = withLogLock(context.projectDir, () => {
        // Numbers count over the whole project: renders/<deliverable>/ is shared by every run.
        const taken = readEvents(context.projectDir).flatMap((e) =>
          isKnownEvent(e) && e.type === 'version.add' && e.data.deliverable === deliverable
            ? [e.data.version]
            : [],
        );
        const version = Math.max(0, ...taken) + 1;
        const path = `renders/${deliverable}/v${version}${extname(record.path)}`;
        mkdirSync(join(context.projectDir, 'renders', deliverable), { recursive: true });
        copyFileSync(
          join(context.projectDir, record.path),
          join(context.projectDir, path),
          constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE,
        );
        const written = append(context, {
          run: context.run,
          by: 'agent',
          type: 'version.add',
          data: { deliverable, version, asset: record.id },
        });
        return { event: written, path };
      });
      printEvent(event, { deliverable, version: event.data.version, path });
    });
  example(add, 'mycs version add clip-1 --asset as_01JD0000000000000000000000');
}
