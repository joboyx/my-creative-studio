import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SETTINGS_FILE } from './settings/load.js';
import type { Settings } from './settings/schema.js';

/**
 * The settings schema, relative to the repo root (the folder that holds `dist/` and `schemas/`).
 */
export const SETTINGS_SCHEMA_PATH = join('schemas', 'settings.schema.json');

/**
 * Finds the installed settings schema: the first `schemas/settings.schema.json` in the folder of
 * `moduleUrl` or a folder above it. Pass `import.meta.url`: the bundle sits in `dist/`, the
 * source in `src/…`, and Node gives the real path, so a symlinked launcher finds it too. Throws
 * when there is none, which means a broken install.
 */
export function findSettingsSchema(moduleUrl: string): string {
  let dir = dirname(fileURLToPath(moduleUrl));
  for (;;) {
    const candidate = join(dir, SETTINGS_SCHEMA_PATH);
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) {
      throw new Error(
        `${SETTINGS_SCHEMA_PATH} was not found above ${dirname(fileURLToPath(moduleUrl))}: reinstall my-creative-studio`,
      );
    }
    dir = parent;
  }
}

/**
 * The starter home settings: the schema for editor autocomplete, the Checkpoints preset, a $10
 * budget, and empty spend caps and hooks to fill in.
 */
export function starterSettings(schemaFile: string): Settings {
  return {
    $schema: pathToFileURL(schemaFile).href,
    gates: { preset: 'checkpoints' },
    budget_usd: 10,
    spend_caps: {},
    hooks: {},
  };
}

/**
 * Writes the starter settings to `<home>/settings.json` unless that file exists; an existing file
 * is never changed. Returns the path and whether this call wrote it.
 */
export function writeStarterSettings(
  home: string,
  schemaFile: string,
): { path: string; written: boolean } {
  const path = join(home, SETTINGS_FILE);
  if (existsSync(path)) return { path, written: false };
  mkdirSync(home, { recursive: true });
  // `wx` refuses to replace a file that appeared since the check above.
  writeFileSync(path, `${JSON.stringify(starterSettings(schemaFile), null, 2)}\n`, { flag: 'wx' });
  return { path, written: true };
}
