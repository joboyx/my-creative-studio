import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { KeysError, resolveKeys } from '../../src/core/index.js';
import { makeTempDir, removeTempDir } from '../temp-dir.js';

/*
 * Key lookup: the environment first, then keys_command of the home settings, which runs once and
 * only when a key is missing from the environment.
 */

let home: string;
let asked: string;

beforeEach(() => {
  home = makeTempDir('mycs-keys-');
  asked = join(home, 'asked.txt');
});

afterEach(() => removeTempDir(home));

/*
 * A keys command: records the names it was asked for, then prints the given lines and exits with
 * the given code.
 */
function keysCommand(lines: string[], code = 0): string {
  const script = join(home, 'keys.mjs');
  writeFileSync(
    script,
    "import { writeFileSync } from 'node:fs';\n" +
      `writeFileSync(${JSON.stringify(asked)}, process.env.MYCS_KEY_NAMES ?? '');\n` +
      `console.log(${JSON.stringify(lines.join('\n'))});\n` +
      `process.exit(${code});\n`,
  );
  return `"${process.execPath}" "${script}"`;
}

const sources = (env: NodeJS.ProcessEnv, command?: string) => ({
  env,
  keysCommand: command,
  home,
  settingsFile: join(home, 'settings.json'),
});

describe('resolveKeys', () => {
  it('takes a key from the environment and does not run keys_command', () => {
    const command = keysCommand(['KEY_A=from-command']);

    const lookup = resolveKeys(['KEY_A'], sources({ KEY_A: 'from-env' }, command));

    expect(lookup).toEqual({ keys: { KEY_A: 'from-env' }, from: { KEY_A: 'env' }, missing: [] });
    expect(existsSync(asked)).toBe(false);
  });

  it('asks keys_command only for the keys the environment lacks', () => {
    const command = keysCommand([
      'noise line',
      'KEY_A=from-command',
      'export KEY_B="quoted value"',
      'KEY_C=not asked',
    ]);

    const lookup = resolveKeys(['KEY_A', 'KEY_B'], sources({ KEY_A: '' }, command));

    expect(readFileSync(asked, 'utf8')).toBe('KEY_A KEY_B');
    expect(lookup).toEqual({
      keys: { KEY_A: 'from-command', KEY_B: 'quoted value' },
      from: { KEY_A: 'keys_command', KEY_B: 'keys_command' },
      missing: [],
    });
  });

  it('names a key found nowhere as missing', () => {
    const lookup = resolveKeys(['KEY_A', 'KEY_B'], sources({}, keysCommand(['KEY_A=a'])));

    expect(lookup.missing).toEqual(['KEY_B']);
  });

  it('leaves out an optional key without running keys_command for it', () => {
    const command = keysCommand(['TOKEN=t']);

    const lookup = resolveKeys(['KEY_A'], sources({ KEY_A: 'a' }, command), ['TOKEN']);

    expect(lookup).toEqual({ keys: { KEY_A: 'a' }, from: { KEY_A: 'env' }, missing: [] });
    expect(existsSync(asked)).toBe(false);
  });

  it('fails on a keys_command that exits non-zero, without its output', () => {
    const command = keysCommand(['KEY_A=secret-value'], 2);

    let error: unknown;
    try {
      resolveKeys(['KEY_A'], sources({}, command));
    } catch (thrown) {
      error = thrown;
    }

    expect(error).toBeInstanceOf(KeysError);
    expect((error as KeysError).message).toBe('keys_command exited with code 2');
    expect(JSON.stringify(error) + (error as KeysError).hint).not.toContain('secret-value');
  });
});
