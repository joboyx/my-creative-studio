import { type Command, Option } from 'commander';
import type { AssetRecord } from '../../core/schema/asset.js';
import type { Tool, ToolValue } from '../../core/tools/contract.js';
import { runTool } from '../../core/tools/runtime.js';
import { runContext } from '../context.js';
import { example } from '../help.js';
import { Refusal, parseNonEmpty, parseNumber, printJson, printJsonError } from '../output.js';
import { requireAsset } from './asset.js';
import { availableModels } from './models.js';

/**
 * Adds one subcommand `mycs run <tool-id>` per tool to the `run` group. Each typed input of the
 * registry entry becomes an option `--<name>` (with `_` as `-`); every tool also takes `--slot`.
 * A run prints the tool contract as one JSON line.
 */
export function registerToolRuns(runGroup: Command, tools: readonly Tool[]): void {
  for (const tool of tools) {
    const { entry } = tool;
    const checks = entry.checks.map((check) => check.name).join(', ');
    const command = runGroup
      .command(entry.id)
      .description(
        `${entry.description} Makes one ${entry.output}${checks === '' ? '' : `; checks: ${checks}`}`,
      );
    const options = Object.entries(entry.inputs).map(([name, input]) => {
      const flag = `--${name.replaceAll('_', '-')}`;
      const option =
        input.type === 'boolean'
          ? new Option(flag, input.help)
          : new Option(`${flag} <${input.type === 'asset' ? 'asset_id' : input.type}>`, input.help);
      if (input.type === 'number') option.argParser(parseNumber);
      if (input.default !== undefined) option.default(input.default);
      if (input.required) option.makeOptionMandatory();
      command.addOption(option);
      return { name, type: input.type, key: option.attributeName() };
    });
    command
      .option('--slot <slot>', 'the shot or output the new asset is a take for', parseNonEmpty)
      .action(async (given: Record<string, unknown>, self: Command) => {
        const context = runContext(self);
        const values: Record<string, ToolValue> = {};
        const assets: Record<string, AssetRecord> = {};
        for (const { name, type, key } of options) {
          const value = given[key];
          if (value === undefined) continue;
          if (type === 'asset') assets[name] = requireAsset(context.projectDir, String(value));
          else values[name] = value as ToolValue;
        }
        const slot = given['slot'] as string | undefined;
        const result = await runTool(context, {
          run: context.run,
          tool,
          values,
          assets,
          ...(slot === undefined ? {} : { slot }),
          // The announcement of a paid call: one JSON line on stderr before the request.
          onReserve: (paid) =>
            printJsonError({
              paid_call: {
                call: paid.call,
                provider: paid.provider,
                model: paid.modelId,
                reserved_usd: paid.usd,
              },
            }),
        });
        if ('refused' in result) throw new Refusal(result.code, result.message);
        printJson(result);
      });
    example(command, entry.example);
    if (entry.craft !== undefined) {
      const read = entry.craft.map((id) => `  $ mycs craft show ${id}`).join('\n');
      command.addHelpText('after', `\nRead first:\n${read}`);
    }
  }
}

/**
 * Registers `mycs tools [--json]`: lists the tool registry. A paid tool lists the models it can
 * call now (`models`, see `availableModels`), and does not show when no provider of its
 * capability has a key.
 */
export function register(program: Command, tools: readonly Tool[]): void {
  const command = program
    .command('tools')
    .description('List the tools that mycs run <tool> starts, with their inputs and checks')
    .option('--json', 'print the registry entries as JSON for agents and scripts')
    .action((options: { json?: boolean }, self: Command) => {
      const available = tools.some((tool) => tool.entry.paid) ? availableModels(self).models : [];
      const entries = tools.flatMap((tool) => {
        if (!tool.entry.paid) return [tool.entry];
        const models = available
          .filter((model) => model.capability === tool.entry.capability)
          .map((model) => model.id);
        return models.length === 0 ? [] : [{ ...tool.entry, models }];
      });
      if (options.json) {
        printJson({ tools: entries });
      } else if (entries.length === 0) {
        process.stdout.write('No tools in this version.\n');
      } else {
        const lines = entries.map(
          (entry) => `${entry.id}  ${entry.capability}  ${entry.description}`,
        );
        process.stdout.write(`${lines.join('\n')}\n`);
      }
    });
  example(command, 'mycs tools --json');
}
