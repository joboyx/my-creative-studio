import type { Command } from 'commander';
import { type RunAction, controlRun } from '../../core/actions/control.js';
import {
  type IntermediateFile,
  removeIntermediates,
  runIntermediates,
} from '../../core/intermediates.js';
import { readAssets } from '../../core/log.js';
import { outdatedDeliveries } from '../../core/review.js';
import type { Author } from '../../core/schema/event.js';
import { readWrap, wrapPaths } from '../../core/wrap-files.js';
import { runContext, runState, unwrap } from '../context.js';
import { byOption, example } from '../help.js';
import { openNotesField } from '../note-list.js';
import { printEvent } from '../output.js';

/**
 * The file count and bytes of a list of intermediate files.
 */
function sizeOf(files: readonly IntermediateFile[]): { files: number; bytes: number } {
  return { files: files.length, bytes: files.reduce((sum, file) => sum + file.bytes, 0) };
}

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
      description:
        'Stop the run for good and write its wrap report (wrap/<run>.md): it cannot be resumed or ended, and it makes no more takes, versions, deliveries or uploads; no paid call or gate can start after it. Only the user stops a run (--by user)',
      reason: true,
    },
    {
      action: 'end',
      description:
        "End the run when its work is done and write its wrap report (wrap/<run>.md); refused on a stopped run, and while a gate waits for the user, checks block delivery, or the final gate has not passed. Removes the run's ProRes intermediate files (their previews stay) unless the setting keep_intermediates is true",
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
      // An ended run needs its ProRes intermediates no more: the page plays their previews.
      const kept = context.settings.keep_intermediates === true;
      const intermediates = kept
        ? { kept: true, ...sizeOf(runIntermediates(context.projectDir, context.run)) }
        : { kept: false, ...removeIntermediates(context.projectDir, context.run) };
      // The end also prints where the wrap report is, how many lessons it proposes, the notes of
      // the user that nobody answered, and the delivered files that a newer version left behind.
      const report = readWrap(context.projectDir, context.run);
      const state = runState(context);
      const parents = new Map(
        readAssets(context.projectDir).map((record) => [record.id, record.parents]),
      );
      const outdated = outdatedDeliveries(state, (asset) => parents.get(asset) ?? []);
      printEvent(event, {
        intermediates,
        wrap: wrapPaths(context.run),
        proposed_lessons: report.lessons.proposed.length,
        ...openNotesField(state),
        ...(outdated.length === 0 ? {} : { outdated_deliveries: outdated }),
      });
    });
    example(
      command,
      reason ? `mycs ${action} --by user --reason "Waiting for the logo files"` : `mycs ${action}`,
    );
  }
}
