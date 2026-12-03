import { join } from 'node:path';
import { resolveKeys } from './keys.js';
import type { Provider } from './schema/models.js';
import { rememberSecret } from './secrets.js';
import { SETTINGS_FILE } from './settings/load.js';

/**
 * The environment variable that holds each provider's key. `keys_command` is asked for the same
 * names.
 */
export const PROVIDER_KEY_ENV: Record<Provider, string> = {
  fal: 'FAL_KEY',
  replicate: 'REPLICATE_API_TOKEN',
  elevenlabs: 'ELEVENLABS_API_KEY',
  openai: 'OPENAI_API_KEY',
  google: 'GEMINI_API_KEY',
};

/**
 * Where provider keys come from: the environment, then `keys_command` of the home settings.
 */
export interface ProviderKeySources {
  /**
   * The environment of the mycs process.
   */
  env: NodeJS.ProcessEnv;
  /**
   * `keys_command` of the home settings, when it is set.
   */
  keysCommand?: string | undefined;
  /**
   * The studio home folder.
   */
  home: string;
}

/**
 * Returns the key of each provider asked for, or null for a provider with none, looked up with
 * `resolveKeys` (the environment first, then one run of `keys_command`). Every key found is
 * registered with `rememberSecret`, so no event, asset record, error or printed line holds it.
 * Throws a KeysError when `keys_command` fails.
 */
export function providerKeys(
  providers: readonly Provider[],
  sources: ProviderKeySources,
): Record<Provider, string | null> {
  const names = providers.map((provider) => PROVIDER_KEY_ENV[provider]);
  const { keys } = resolveKeys(names, {
    env: sources.env,
    keysCommand: sources.keysCommand,
    home: sources.home,
    settingsFile: join(sources.home, SETTINGS_FILE),
  });
  const found = {} as Record<Provider, string | null>;
  for (const provider of providers) {
    const key = keys[PROVIDER_KEY_ENV[provider]];
    if (key !== undefined) rememberSecret(key);
    found[provider] = key ?? null;
  }
  return found;
}
