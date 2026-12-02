import type { Command } from 'commander';
import type { Author } from '../../core/schema/event.js';
import { type RunContext, append, runContext } from '../context.js';
import { byOption, example } from '../help.js';
import { printEvent } from '../output.js';

interface ControlOptions {
  by: Author;
  reason?: string;
}

type ControlType = 'run.pause' | 'run.resume' | 'run.stop' | 'run.end';

function write(context: RunContext, type: ControlType, options: ControlOptions) {
  const base = { run: context.run, by: options.by };
  const reason = options.reason === undefined ? {} : { reason: options.reason };
  switch (type) {
    case 'run.pause':
      return append(context, { ...base, type, data: reason });
    case 'run.stop':
      return append(context, { ...base, type, data: reason });
    case 'run.resume':
    case 'run.end':
      return append(context, { ...base, type, data: {} });
  }
}

/**
 * Registers `mycs pause`, `resume`, `stop` and `end`: the run controls.
 */
export function register(program: Command): void {
  const commands: { name: string; type: ControlType; description: string; reason: boolean }[] = [
    { name: 'pause', type: 'run.pause', description: 'Pause the run', reason: true },
    { name: 'resume', type: 'run.resume', description: 'Resume a paused run', reason: false },
    {
      name: 'stop',
      type: 'run.stop',
      description: 'Stop the run; no paid call can start after it',
      reason: true,
    },
    {
      name: 'end',
      type: 'run.end',
      description: 'End the run when its work is done',
      reason: false,
    },
  ];
  for (const { name, type, description, reason } of commands) {
    const command = program.command(name).description(description).addOption(byOption());
    if (reason) command.option('--reason <reason>', 'why, shown in the feed');
    command.action((options: ControlOptions, self: Command) => {
      printEvent(write(runContext(self), type, options));
    });
    example(
      command,
      reason ? `mycs ${name} --by user --reason "Waiting for the logo files"` : `mycs ${name}`,
    );
  }
}
