import type { Command } from 'commander';
import { ulid } from 'ulid';
import { withLogLock } from '../../core/log-lock.js';
import { canonicalProvider, checkPaidCall } from '../../core/rules/spend.js';
import { productionStop } from '../../core/rules/stops.js';
import type { RunState } from '../../core/run-state.js';
import { append, projectContext, readRun, runContext, runState } from '../context.js';
import { example } from '../help.js';
import { CliError, Refusal, parseUsd, printEvent } from '../output.js';

interface ReserveOptions {
  provider: string;
  usd: number;
  model?: string;
}

/*
 * A settle or release must name a call that is still reserved: a typo would else settle money
 * against no reservation.
 */
function reservedCall(state: RunState, call: string): void {
  const entry = state.spend.byCall[call];
  if (entry?.state === 'reserved') return;
  const open = Object.entries(state.spend.byCall)
    .filter(([, value]) => value.state === 'reserved')
    .map(([id]) => id);
  throw new CliError(
    entry === undefined ? `no reserved call "${call}"` : `call "${call}" is already ${entry.state}`,
    open.length === 0
      ? 'reserve one first with mycs spend reserve --provider <p> --usd <n>'
      : `reserved calls: ${open.join(', ')}`,
  );
}

/**
 * Registers `mycs spend reserve`, `settle` and `release`: the money of paid calls.
 */
export function register(program: Command): void {
  const group = program.command('spend').description('Reserve, settle or release paid calls');
  example(group, 'mycs spend reserve --provider example --usd 1.20');

  const reserve = group
    .command('reserve')
    .description('Reserve money for a paid call before it starts; refused (exit 3) by the rules')
    .requiredOption('--provider <provider>', 'the provider of the call')
    .requiredOption('--usd <amount>', 'the estimated cost in US dollars', parseUsd)
    .option('--model <model>', 'the model of the call')
    .action((options: ReserveOptions, self: Command) => {
      const project = projectContext(self);
      // The check and the reservation are one step: parallel reserves must not all pass the budget.
      const event = withLogLock(project.projectDir, () => {
        // One read and one fold of the log: it picks the run and gives its state.
        const { context, state } = readRun(self, project);
        const provider = canonicalProvider(options.provider);
        const decision = checkPaidCall(
          state,
          { provider, usd: options.usd },
          context.settings.spend_caps,
        );
        if (!decision.ok) throw new Refusal(decision.code, decision.message);
        return append(context, {
          run: context.run,
          by: 'studio',
          type: 'spend.reserve',
          data: {
            call: `sp_${ulid()}`,
            provider,
            usd: options.usd,
            ...(options.model === undefined ? {} : { model: options.model }),
          },
        });
      });
      printEvent(event, { call: event.data.call });
    });
  example(reserve, 'mycs spend reserve --provider example --model video-1 --usd 3.60');

  const settle = group
    .command('settle')
    .description('Record what a reserved call cost; pauses the run when spend goes over budget')
    .argument('<call>', 'the call id from spend reserve')
    .requiredOption('--usd <amount>', 'the real cost in US dollars', parseUsd)
    .action((call: string, options: { usd: number }, self: Command) => {
      const context = runContext(self);
      const { event, paused } = withLogLock(context.projectDir, () => {
        reservedCall(runState(context), call);
        const settled = append(context, {
          run: context.run,
          by: 'studio',
          type: 'spend.settle',
          data: { call, usd: options.usd },
        });
        const after = runState(context);
        const stop = productionStop(after);
        // The studio pause goes in also over an agent's pause, so only the user can resume a stop.
        const userHolds = after.paused && after.pausedBy !== 'agent';
        if (stop === null || userHolds) return { event: settled, paused: null };
        append(context, {
          run: context.run,
          by: 'studio',
          type: 'run.pause',
          data: { reason: stop.message },
        });
        return { event: settled, paused: stop };
      });
      printEvent(event, paused === null ? { call } : { call, paused });
    });
  example(settle, 'mycs spend settle sp_01JD0000000000000000000000 --usd 3.40');

  const release = group
    .command('release')
    .description('Release a reservation without a charge (the call did not run)')
    .argument('<call>', 'the call id from spend reserve')
    .action((call: string, _options: unknown, self: Command) => {
      const context = runContext(self);
      const event = withLogLock(context.projectDir, () => {
        reservedCall(runState(context), call);
        return append(context, {
          run: context.run,
          by: 'studio',
          type: 'spend.release',
          data: { call },
        });
      });
      printEvent(event, { call });
    });
  example(release, 'mycs spend release sp_01JD0000000000000000000000');
}
