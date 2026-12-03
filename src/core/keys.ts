import { mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

/**
 * How long `keys_command` may run, in milliseconds.
 */
export const KEYS_COMMAND_TIMEOUT_MS = 30_000;

/**
 * A key lookup that cannot go on: `keys_command` failed or did not end in time. The message
 * never holds the command or its output, which can hold a key.
 */
export class KeysError extends Error {
  /**
   * What to do next, as one line.
   */
  readonly hint: string;

  /**
   * Makes the error from what went wrong and what to do next.
   */
  constructor(message: string, hint: string) {
    super(message);
    this.name = 'KeysError';
    this.hint = hint;
  }
}

/**
 * Where keys come from: the environment of the mycs process, and `keys_command` of the home
 * settings. The settings loader reads `keys_command` from the home settings only, so a project
 * settings file can never name the command.
 */
export interface KeySources {
  /**
   * The environment of the mycs process.
   */
  env: NodeJS.ProcessEnv;
  /**
   * `keys_command` of the home settings, when it is set.
   */
  keysCommand?: string | undefined;
  /**
   * The studio home folder: the working folder of `keys_command`.
   */
  home: string;
  /**
   * The home settings file, named in hints.
   */
  settingsFile: string;
}

/**
 * The keys found by name, where each came from, and the names found nowhere.
 */
export interface KeyLookup {
  /**
   * The keys found, by variable name.
   */
  keys: Record<string, string>;
  /**
   * Where each key came from.
   */
  from: Record<string, 'env' | 'keys_command'>;
  /**
   * The names found neither in the environment nor in the output of `keys_command`.
   */
  missing: string[];
}

// A `NAME=value` line, with an optional `export ` and optional quotes around the value.
const KEY_LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*?)\s*$/;

function unquote(value: string): string {
  const quoted = /^(['"])(.*)\1$/.exec(value);
  return quoted === null ? value : quoted[2]!;
}

/**
 * Looks up keys by their environment variable names. Order: the environment first (a variable
 * that is set and not empty), then `keys_command` from the home settings, which runs once and only
 * when a key is not in the environment. `keys_command` runs through the shell in the studio home
 * folder with `MYCS_KEY_NAMES` set to the names it is asked for (space-separated) and prints
 * `NAME=value` lines (for example from a password manager); other lines are not read. No value
 * is ever printed or logged. `optional` names (such as a session token) are taken from the same
 * places but never start `keys_command` on their own and never count as missing.
 */
export function resolveKeys(
  names: readonly string[],
  sources: KeySources,
  optional: readonly string[] = [],
): KeyLookup {
  const keys: Record<string, string> = {};
  const from: Record<string, 'env' | 'keys_command'> = {};
  const all = [...names, ...optional];
  for (const name of all) {
    const value = sources.env[name] ?? '';
    if (value !== '') {
      keys[name] = value;
      from[name] = 'env';
    }
  }
  let missing = names.filter((name) => keys[name] === undefined);
  if (missing.length === 0 || sources.keysCommand === undefined) return { keys, from, missing };

  const asked = all.filter((name) => keys[name] === undefined);
  mkdirSync(sources.home, { recursive: true });
  const result = spawnSync(sources.keysCommand, {
    shell: true,
    cwd: sources.home,
    env: { ...sources.env, MYCS_KEY_NAMES: asked.join(' ') },
    encoding: 'utf8',
    timeout: KEYS_COMMAND_TIMEOUT_MS,
    stdio: ['ignore', 'pipe', 'ignore'],
    windowsHide: true,
  });
  const hint = `check keys_command in ${sources.settingsFile}; it prints NAME=value lines`;
  if (result.error !== undefined) {
    const timedOut = (result.error as NodeJS.ErrnoException).code === 'ETIMEDOUT';
    throw new KeysError(
      timedOut
        ? `keys_command did not end in ${KEYS_COMMAND_TIMEOUT_MS / 1000} s`
        : 'keys_command could not start',
      hint,
    );
  }
  if (result.status !== 0) {
    throw new KeysError(`keys_command exited with code ${String(result.status)}`, hint);
  }
  for (const line of result.stdout.split(/\r?\n/)) {
    const match = KEY_LINE.exec(line);
    if (match === null) continue;
    const [, name, raw] = match;
    const value = unquote(raw!);
    if (asked.includes(name!) && value !== '') {
      keys[name!] = value;
      from[name!] = 'keys_command';
    }
  }
  missing = missing.filter((name) => keys[name] === undefined);
  return { keys, from, missing };
}
