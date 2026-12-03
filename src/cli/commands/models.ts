import type { Command } from 'commander';
import { KeysError } from '../../core/keys.js';
import { loadModels } from '../../core/models.js';
import { PROVIDER_KEY_ENV, providerKeys } from '../../core/provider-keys.js';
import { PAID_CAPABILITIES, PROVIDERS, type ModelEntry } from '../../core/schema/models.js';
import { studioHome } from '../../core/settings/home.js';
import { loadSettings } from '../../core/settings/load.js';
import { projectDirOf } from '../context.js';
import { example } from '../help.js';
import { CliError, printJson, printJsonError } from '../output.js';

/**
 * The paid models a user can call now: the ones whose provider has a key. A provider with no key
 * does not show; `hidden` names it and the variable that would add it.
 */
export interface AvailableModels {
  /**
   * The models of providers with a key.
   */
  models: ModelEntry[];
  /**
   * The providers with no key, and the environment variable each needs.
   */
  hidden: { provider: string; key: string }[];
}

/**
 * Lists the paid models whose provider has a key (the environment, then `keys_command` of the
 * home settings, which runs at most once). When `keys_command` fails, only the environment
 * counts and a warning line goes to stderr.
 */
export function availableModels(command: Command): AvailableModels {
  const home = studioHome();
  const { settings } = loadSettings({ projectDir: projectDirOf(command), home });
  const models = loadModels(home);
  const used = PROVIDERS.filter((provider) => models.some((model) => model.provider === provider));
  let keys: Record<string, string | null>;
  try {
    keys = providerKeys(used, { env: process.env, keysCommand: settings.keys_command, home });
  } catch (error) {
    // A broken keys_command must not hide the providers that have a key in the environment.
    if (!(error instanceof KeysError)) throw error;
    printJsonError({ warning: error.message, hint: error.hint });
    keys = providerKeys(used, { env: process.env, home });
  }
  return {
    models: models.filter((model) => keys[model.provider] !== null),
    hidden: used
      .filter((provider) => keys[provider] === null)
      .map((provider) => ({ provider, key: PROVIDER_KEY_ENV[provider] })),
  };
}

/**
 * Registers `mycs models [capability] [--json]`: the paid models of the model list (shipped and
 * drop-ins of the studio home) whose provider has a key, with their inputs, limits and prices.
 */
export function register(program: Command): void {
  const command = program
    .command('models')
    .description(
      'List the paid models you can call (their provider has a key), with inputs and prices',
    )
    .argument('[capability]', `only one capability: ${PAID_CAPABILITIES.join(', ')}`)
    .option('--json', 'print the model entries as JSON for agents and scripts')
    .action((capability: string | undefined, options: { json?: boolean }, self: Command) => {
      if (
        capability !== undefined &&
        !(PAID_CAPABILITIES as readonly string[]).includes(capability)
      ) {
        throw new CliError(
          `no capability "${capability}"`,
          `use one of: ${PAID_CAPABILITIES.join(', ')}`,
        );
      }
      const { models, hidden } = availableModels(self);
      const shown = models.filter(
        (model) => capability === undefined || model.capability === capability,
      );
      if (options.json) {
        printJson({ models: shown, hidden });
        return;
      }
      const lines = shown.map(
        (model) =>
          `${model.id}  ${model.capability}  ${model.provider}  ${priceText(model)}  checked ${model.checked}`,
      );
      if (lines.length === 0) lines.push('No paid model can run: no provider has a key.');
      for (const { provider, key } of hidden) lines.push(`(${provider} hidden: set ${key})`);
      process.stdout.write(`${lines.join('\n')}\n`);
    });
  example(command, 'mycs models video.generate --json');
}

function priceText(model: ModelEntry): string {
  const { cost } = model;
  const usd =
    typeof cost.usd === 'number'
      ? `$${cost.usd}`
      : Object.entries(cost.usd)
          .map(([key, value]) => `${key} $${value}`)
          .join(', ');
  const unit: Record<string, string> = {
    'run-second': 'second of run time',
    'input-minute': 'started minute of the source',
  };
  return `${usd} per ${unit[cost.per] ?? cost.per}`;
}
