import { type Command, Option } from 'commander';
import { readEvents } from '../../core/log.js';
import { withLogLock } from '../../core/log-lock.js';
import { DEFAULT_PRESET } from '../../core/rules/gates.js';
import { gatePreset, size } from '../../core/schema/event.js';
import type { GatePreset, Size } from '../../core/schema/event.js';
import { append, projectContext } from '../context.js';
import { example } from '../help.js';
import { CliError, parseUsd, printJson } from '../output.js';

interface StartOptions {
  title: string;
  size: Size;
  budget?: number;
  gates?: GatePreset;
  workflow?: string;
}

/**
 * Returns the next run id: `r<N+1>`, where N is the highest run number in the log.
 */
function nextRunId(runs: readonly string[]): string {
  const numbers = runs.map((run) => /^r(\d+)$/.exec(run)?.[1]).map(Number);
  const highest = Math.max(0, ...numbers.filter(Number.isFinite));
  return `r${highest + 1}`;
}

/**
 * Registers `mycs run start`: starts a new run in the project. Each `gates.overrides` entry of the
 * settings becomes one `gates.set` event after `run.start`.
 */
export function register(program: Command): void {
  const group = program.command('run').description('Start a run');
  example(group, 'mycs run start --title "Launch cut" --size standard --budget 20');

  const start = group
    .command('start')
    .description('Start a new run; prints its id')
    .requiredOption('--title <title>', 'the run title')
    .addOption(
      new Option(
        '--size <size>',
        'the job size; it picks the stages; paid generation needs standard or full',
      )
        .choices(size.options)
        .makeOptionMandatory(),
    )
    .option(
      '--budget <usd>',
      'the budget in US dollars; defaults to budget_usd in settings',
      parseUsd,
    )
    .addOption(
      new Option(
        '--gates <preset>',
        'the gate preset; defaults to gates.preset in settings, else checkpoints',
      ).choices(gatePreset.options),
    )
    .option('--workflow <name>', 'the workflow the run follows')
    .action((options: StartOptions, self: Command) => {
      const context = projectContext(self);
      const budget = options.budget ?? context.settings.budget_usd;
      if (budget === undefined) {
        throw new CliError(
          'no budget: --budget is missing and settings have no budget_usd',
          'pass --budget <usd>, for example --budget 20',
        );
      }
      const data = {
        title: options.title,
        size: options.size,
        budget_usd: budget,
        gates: options.gates ?? context.settings.gates?.preset ?? DEFAULT_PRESET,
        ...(options.workflow === undefined ? {} : { workflow: options.workflow }),
      };
      // The lock keeps two parallel starts from taking the same run id.
      const run = withLogLock(context.projectDir, () => {
        const runs = readEvents(context.projectDir)
          .filter((event) => event.type === 'run.start')
          .map((event) => event.run);
        const id = nextRunId(runs);
        append(context, { run: id, by: 'agent', type: 'run.start', data });
        return id;
      });
      // The per-gate modes of the settings apply over the preset, as events the page can show.
      for (const [gate, mode] of Object.entries(context.settings.gates?.overrides ?? {})) {
        append(context, { run, by: 'studio', type: 'gates.set', data: { gate, mode } });
      }
      printJson({ run });
    });
  example(
    start,
    'mycs run start --title "Launch cut" --size standard --budget 20 --gates checkpoints',
  );
}
