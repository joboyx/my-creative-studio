import type { Command } from 'commander';
import { readEvents } from '../../core/log.js';
import { fold } from '../../core/projection.js';
import { statusLines, summarize } from '../../core/status-summary.js';
import { existingProjectDir, selectRun } from '../context.js';
import { printJson } from '../output.js';

/**
 * The options of `mycs status`.
 */
interface StatusOptions {
  /**
   * Print the summary as JSON.
   */
  json?: boolean;
}

/**
 * Adds `mycs status [--json]`: what waits for the user, the spend, and what stops the run, for
 * the project and run of the global `--project` and `--run` options. Exits 0, also when there is
 * no run yet. It only reads, so it starts no hooks.
 */
export function registerStatus(program: Command): void {
  program
    .command('status')
    .description('Show what is waiting, the spend and what stops the run')
    .option('--json', 'print the summary as JSON for agents and scripts')
    .action((options: StatusOptions, command: Command) => {
      const events = readEvents(existingProjectDir(command));
      const runId = selectRun(command, events);
      const summary = summarize(runId === undefined ? fold([]) : fold(events, runId));
      if (options.json) {
        printJson(summary);
      } else if (summary.run === null) {
        process.stdout.write('No run yet: start one with mycs run start\n');
      } else {
        process.stdout.write(`${statusLines(summary).join('\n')}\n`);
      }
    });
}
