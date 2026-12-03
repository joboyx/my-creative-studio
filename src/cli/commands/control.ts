import type { Command } from 'commander';
import { type RunAction, controlRun } from '../../core/actions/control.js';
import type { Author } from '../../core/schema/event.js';
import { readWrap, wrapPaths } from '../../core/wrap-files.js';
import { runContext, unwrap } from '../context.js';
import { byOption, example } from '../help.js';
import { printEvent } from '../output.js';

interface ControlOptions {
  by: Author;
  reason?: string;
}

/**
 * Registers `mycs pause`, `resume`, `stop` and `end`: the run controls.
 */
export function register(program: Command): void {
  const commands: { action: RunAction; description: string; reason: boolean }[] = [
    { action: 'pause', description: 'Pause the run', reason: true },
    { action: 'resume', description: 'Resume a paused run', reason: false },
    {
      action: 'stop',
      description: 'Stop the run; no paid call can start after it',
      reason: true,
    },
    {
      action: 'end',
      description:
        'End the run when its work is done and write its wrap report (wrap/<run>.md); refused while a gate waits for the user, checks block delivery, or the final gate has not passed',
      reason: false,
    },
  ];
  for (const { action, description, reason } of commands) {
    const command = program.command(action).description(description).addOption(byOption());
    if (reason) command.option('--reason <reason>', 'why, shown in the feed');
    command.action((options: ControlOptions, self: Command) => {
      const context = runContext(self);
      const event = unwrap(
        controlRun(context, {
          run: context.run,
          action,
          by: options.by,
          reason: options.reason,
        }),
      );
      if (action !== 'end') {
        printEvent(event);
        return;
      }
      // The end prints where the wrap report is and how many lessons it proposes.
      const report = readWrap(context.projectDir, context.run);
      printEvent(event, {
        wrap: wrapPaths(context.run),
        proposed_lessons: report.lessons.proposed.length,
      });
    });
    example(
      command,
      reason ? `mycs ${action} --by user --reason "Waiting for the logo files"` : `mycs ${action}`,
    );
  }
}
