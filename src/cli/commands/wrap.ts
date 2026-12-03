import type { Command } from 'commander';
import { wrapMarkdown } from '../../core/wrap.js';
import { readWrap, wrapPaths, writeWrapFiles } from '../../core/wrap-files.js';
import { runContext } from '../context.js';
import { example } from '../help.js';
import { printJson } from '../output.js';

/**
 * Registers `mycs wrap`: the wrap report of a run (W7), with the lessons it proposes.
 */
export function register(program: Command): void {
  const command = program
    .command('wrap')
    .description(
      'Print the wrap report of the run: promised against delivered, checks, review rounds, spend per provider, time per stage, tools, rights, files and the lessons it proposes; on an ended run it also writes wrap/<run>.md and .json again',
    )
    .option('--json', 'print the report as JSON for agents and scripts')
    .action((options: { json?: boolean }, self: Command) => {
      const context = runContext(self);
      const current = readWrap(context.projectDir, context.run);
      // An ended run keeps its files in step; an open run's report is only printed.
      const report =
        current.state === 'ended'
          ? writeWrapFiles(context.projectDir, context.run).report
          : current;
      if (options.json) {
        printJson({
          ...(report.state === 'ended' ? { files: wrapPaths(context.run) } : {}),
          report,
        });
        return;
      }
      process.stdout.write(wrapMarkdown(report));
    });
  example(command, 'mycs wrap --json');
}
