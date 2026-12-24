import { type Command, Option } from 'commander';
import { rememberProject } from '../../core/library.js';
import { readEvents } from '../../core/log.js';
import { withLogLock } from '../../core/log-lock.js';
import { DEFAULT_PRESET } from '../../core/rules/gates.js';
import { gatePreset, size } from '../../core/schema/event.js';
import type { Author, GatePreset, Size } from '../../core/schema/event.js';
import { settleDangling } from '../../core/spend-calls.js';
import { closeDeadWork } from '../../core/work.js';
import { shippedWorkflowDir, workflowWords } from '../../core/workflows.js';
import { append, projectContext } from '../context.js';
import { byOption, example } from '../help.js';
import { parseUsd, printJson } from '../output.js';

interface StartOptions {
  title: string;
  size: Size;
  budget?: number;
  gates?: GatePreset;
  workflow?: string;
  by: Author;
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
 * settings becomes one `gates.set` event after `run.start`. Returns the `run` group, so the tools
 * can add their `mycs run <tool-id>` subcommands to it.
 */
export function register(program: Command): Command {
  const group = program.command('run').description('Start a run, or run a tool (mycs tools)');
  example(group, 'mycs run start --title "Launch cut" --size standard');

  const start = group
    .command('start')
    .description(
      'Start a new run; prints its id. The preset and budget come from the home settings; only the user picks others (--by user)',
    )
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
      'the budget in US dollars, a user decision (--by user); defaults to budget_usd in the home settings, else 0, and to 0 for a quick job. At 0 the job is free: paid calls are refused and the checkpoints preset asks at no gate',
      parseUsd,
    )
    .addOption(
      new Option(
        '--gates <preset>',
        'the gate preset, a user decision (--by user); defaults to gates.preset in the home settings, else checkpoints',
      ).choices(gatePreset.options),
    )
    .option('--workflow <name>', 'the workflow the run follows')
    .addOption(byOption())
    .action((options: StartOptions, self: Command) => {
      const context = projectContext(self);
      // A quick job makes no paid calls. A run nobody gave a budget is free: it cannot spend.
      const budget =
        options.budget ?? (options.size === 'quick' ? 0 : (context.settings.budget_usd ?? 0));
      /*
       * Who picked the preset and the budget: the user (relayed by the agent with --by user), the
       * agent (append refuses it: needs_user), or the studio from the user's home settings.
       */
      const picked = options.budget !== undefined || options.gates !== undefined;
      const by: Author = options.by === 'user' ? 'user' : picked ? 'agent' : 'studio';
      const roots = { ...context, shipped: shippedWorkflowDir() };
      const { part } = workflowWords(roots, options.workflow);
      const data = {
        title: options.title,
        size: options.size,
        budget_usd: budget,
        gates: options.gates ?? context.settings.gates?.preset ?? DEFAULT_PRESET,
        ...(options.workflow === undefined ? {} : { workflow: options.workflow }),
        ...(part === undefined ? {} : { part_name: part }),
      };
      /*
       * A paid call whose process was killed or crashed leaves its reservation open; settle
       * those first (at their reserved worst case), so no run starts with money held by nobody.
       */
      const settled = settleDangling(context);
      closeDeadWork(context);
      // The lock keeps two parallel starts from taking the same run id.
      const run = withLogLock(context.projectDir, () => {
        const runs = readEvents(context.projectDir)
          .filter((event) => event.type === 'run.start')
          .map((event) => event.run);
        const id = nextRunId(runs);
        append(context, { run: id, by, type: 'run.start', data });
        return id;
      });
      // The per-gate modes of the settings apply over the preset, as events the page can show.
      for (const [gate, mode] of Object.entries(context.settings.gates?.overrides ?? {})) {
        append(context, { run, by: 'studio', type: 'gates.set', data: { gate, mode } });
      }
      // The library lists the runs of every project the studio home knows.
      rememberProject(context.home, context.projectDir);
      printJson(settled.length === 0 ? { run } : { run, settled_dangling: settled });
    });
  example(
    start,
    'mycs run start --title "Launch cut" --size standard',
    'mycs run start --title "Launch cut" --size standard --budget 20 --gates steer --by user',
  );
  return group;
}
