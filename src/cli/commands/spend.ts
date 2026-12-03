import type { Command } from 'commander';
import type { RunState } from '../../core/run-state.js';
import { releaseCall, reserveCall, settleCall } from '../../core/spend-calls.js';
import { projectContext, readRun, runContext, runState } from '../context.js';
import { example } from '../help.js';
import { CliError, Refusal, parseUsd, printEvent } from '../output.js';

interface ReserveOptions {
  provider: string;
  usd: number;
  model?: string;
}

/*
 * A settle or release must name a call that is still reserved and was reserved by hand: a typo
 * would else settle money against no reservation, and closing the reservation of a paid tool
 * that still runs would free money the call can still spend.
 */
function reservedCall(state: RunState, call: string): void {
  const entry = state.spend.byCall[call];
  if (entry?.state === 'reserved' && entry.owner !== undefined) {
    throw new Refusal(
      'call_owned',
      `Call ${call} belongs to a paid tool run (process ${entry.owner.pid}); it settles or releases its own call when it ends. Wait for that run; if its process was killed, mycs run start settles the call at its reserved cost.`,
    );
  }
  if (entry?.state === 'reserved') return;
  const open = Object.entries(state.spend.byCall)
    .filter(([, value]) => value.state === 'reserved' && value.owner === undefined)
    .map(([id]) => id);
  throw new CliError(
    entry === undefined ? `no reserved call "${call}"` : `call "${call}" is already ${entry.state}`,
    open.length === 0
      ? 'reserve one first with mycs spend reserve --provider <p> --usd <n>'
      : `reserved calls: ${open.join(', ')}`,
  );
}

/**
 * Registers `mycs spend reserve`, `settle` and `release`: the money of paid calls the agent makes
 * outside the paid tools. The steps are the ones the paid tools use (`src/core/spend-calls.ts`).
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
      // The run is picked before the lock; reserveCall checks and writes under it.
      const { context } = readRun(self, project);
      const result = reserveCall(context, {
        run: context.run,
        provider: options.provider,
        usd: options.usd,
        ...(options.model === undefined ? {} : { model: options.model }),
      });
      if ('refused' in result) throw new Refusal(result.code, result.message);
      printEvent(result, { call: result.data.call });
    });
  example(reserve, 'mycs spend reserve --provider example --model video-1 --usd 3.60');

  const settle = group
    .command('settle')
    .description('Record what a reserved call cost; pauses the run when spend goes over budget')
    .argument('<call>', 'the call id from spend reserve')
    .requiredOption('--usd <amount>', 'the real cost in US dollars', parseUsd)
    .action((call: string, options: { usd: number }, self: Command) => {
      const context = runContext(self);
      const { event, paused } = settleCall(context, context.run, { call, usd: options.usd }, () =>
        reservedCall(runState(context), call),
      );
      printEvent(event, paused === null ? { call } : { call, paused });
    });
  example(settle, 'mycs spend settle sp_01JD0000000000000000000000 --usd 3.40');

  const release = group
    .command('release')
    .description('Release a reservation without a charge (the call did not run)')
    .argument('<call>', 'the call id from spend reserve')
    .action((call: string, _options: unknown, self: Command) => {
      const context = runContext(self);
      const event = releaseCall(context, context.run, call, undefined, () =>
        reservedCall(runState(context), call),
      );
      printEvent(event, { call });
    });
  example(release, 'mycs spend release sp_01JD0000000000000000000000');
}
