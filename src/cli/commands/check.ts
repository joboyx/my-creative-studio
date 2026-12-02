import { type Command, Option } from 'commander';
import {
  type CheckKind,
  type CheckVerdict,
  checkKind,
  checkVerdict,
} from '../../core/schema/event.js';
import { withLogLock } from '../../core/log-lock.js';
import { checkIdFor } from '../../core/rules/delivery.js';
import { newCheckId } from '../../core/schema/ids.js';
import type { RunState } from '../../core/run-state.js';
import { append, projectContext, readRun } from '../context.js';
import { example } from '../help.js';
import { CliError, printEvent } from '../output.js';
import { requireAsset } from './asset.js';

interface RecordOptions {
  asset: string;
  kind: CheckKind;
  name: string;
  verdict: CheckVerdict;
  value?: string;
  note?: string;
  id?: string;
}

// A value that reads as a plain number is stored as a number, so the page can compare it.
const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;

/*
 * `--id` records a new result of an existing check, so it must name a check of the run on the
 * same asset: an id from another asset would overwrite that asset's verdict (clear a fail on a
 * take that is still picked). A check recorded with no asset may get one.
 */
function requireSameCheck(state: RunState, id: string, asset: string): void {
  const existing = state.checks[id];
  if (existing === undefined) {
    throw new CliError(
      `no check "${id}" in run ${state.run ?? ''}`,
      'leave out --id to record a new check, or use a check id that mycs status or a refusal named',
    );
  }
  if (existing.asset !== undefined && existing.asset !== asset) {
    throw new CliError(
      `check "${id}" is on asset ${existing.asset}, not ${asset}`,
      `record it with --asset ${existing.asset}, or leave out --id to record a new check on ${asset}`,
    );
  }
}

/**
 * Registers `mycs check record`: records a check that the agent, a reviewer or the user made.
 */
export function register(program: Command): void {
  const group = program.command('check').description('Record checks');
  example(
    group,
    'mycs check record --asset as_01JD0000000000000000000000 --kind looked --name framing --verdict pass',
  );

  const record = group
    .command('record')
    .description(
      'Record a check on an asset; a check run again keeps its id, so the new verdict replaces the old one. A check that did not run is not_run, never pass, and blocks delivery until the user accepts it',
    )
    .requiredOption('--asset <id>', 'the checked asset (as_...)')
    .addOption(
      new Option(
        '--kind <kind>',
        'who checked: measured (code), looked (the working agent), reviewed (an independent reviewer), human (the user)',
      )
        .choices(checkKind.options)
        .makeOptionMandatory(),
    )
    .requiredOption('--name <name>', 'the check name, such as framing or reviewer')
    .addOption(
      new Option('--verdict <verdict>', 'the result')
        .choices(checkVerdict.options)
        .makeOptionMandatory(),
    )
    .option('--value <value>', 'what was measured or scored, a number or a short text')
    .option('--note <text>', 'the evidence: what was looked at and what was found')
    .option(
      '--id <ck_id>',
      'the check to record a new result for (default: the latest check of the run with the same asset, kind and name, else a new id)',
    )
    .action((options: RecordOptions, self: Command) => {
      const project = projectContext(self);
      requireAsset(project.projectDir, options.asset);
      const { value, note } = options;
      // The lock keeps two parallel records of one check from taking two ids.
      const event = withLogLock(project.projectDir, () => {
        const { context, state } = readRun(self, project);
        const identity = { asset: options.asset, kind: options.kind, name: options.name };
        if (options.id !== undefined) requireSameCheck(state, options.id, options.asset);
        return append(context, {
          run: context.run,
          by: 'agent',
          type: 'check',
          data: {
            id: options.id ?? checkIdFor(state, identity) ?? newCheckId(),
            ...identity,
            verdict: options.verdict,
            ...(value === undefined
              ? {}
              : { value: PLAIN_NUMBER.test(value) ? Number(value) : value }),
            ...(note === undefined ? {} : { evidence: note }),
          },
        });
      });
      printEvent(event, { check: event.data.id, verdict: event.data.verdict });
    });
  example(
    record,
    'mycs check record --id ck_01JD0000000000000000000000 --asset as_01JD0000000000000000000000 --kind measured --name loudness --verdict pass   # a new result for a check',
    'mycs check record --asset as_01JD0000000000000000000000 --kind reviewed --name reviewer --verdict fail --value 6 --note "Captions cover the face at 0:12"',
    'mycs check record --asset as_01JD0000000000000000000000 --kind reviewed --name reviewer --verdict not_run --note "No reviewer is set up"',
  );
}
