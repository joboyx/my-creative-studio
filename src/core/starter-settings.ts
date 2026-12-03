import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { findInstalledFile } from './installed-file.js';
import { SETTINGS_FILE } from './settings/load.js';
import type { Settings } from './settings/schema.js';

/**
 * The settings schema, relative to the repo root (the folder that holds `dist/` and `schemas/`).
 */
export const SETTINGS_SCHEMA_PATH = join('schemas', 'settings.schema.json');

/**
 * The name of the schema copy in the studio home, next to `settings.json`.
 */
export const HOME_SCHEMA_FILE = 'settings.schema.json';

/**
 * Finds the installed settings schema: the first `schemas/settings.schema.json` in the folder of
 * `moduleUrl` or a folder above it. Pass `import.meta.url`: the bundle sits in `dist/`, the
 * source in `src/…`, and Node gives the real path, so a symlinked launcher finds it too. Throws
 * when there is none, which means a broken install.
 */
export function findSettingsSchema(moduleUrl: string): string {
  return findInstalledFile(moduleUrl, SETTINGS_SCHEMA_PATH);
}

/**
 * Copies the installed settings schema into the studio home as `settings.schema.json`,
 * replacing an older copy, and returns the copy's path. The home settings link the copy by a
 * relative path, so they keep working when the install moves; each `mycs setup` refreshes it.
 */
export function copySettingsSchema(home: string, schemaFile: string): string {
  mkdirSync(home, { recursive: true });
  const copy = join(home, HOME_SCHEMA_FILE);
  copyFileSync(schemaFile, copy);
  return copy;
}

/**
 * The starter home settings: the schema copy next to the file for editor autocomplete, the
 * Checkpoints preset, and empty spend caps and hooks to fill in. It holds no budget: the agent
 * may run `mycs setup --yes`, and a budget is the user's decision, so with none in the settings
 * each run asks the user for one (`mycs run start` exit 1 `no budget`) until the user sets
 * `budget_usd` here.
 */
export function starterSettings(): Settings {
  return {
    $schema: `./${HOME_SCHEMA_FILE}`,
    gates: { preset: 'checkpoints' },
    spend_caps: {},
    hooks: {},
  };
}

/**
 * Writes the starter settings to `<home>/settings.json` unless that file exists; an existing file
 * is never changed. Returns the path and whether this call wrote it.
 */
export function writeStarterSettings(home: string): { path: string; written: boolean } {
  const path = join(home, SETTINGS_FILE);
  if (existsSync(path)) return { path, written: false };
  mkdirSync(home, { recursive: true });
  // `wx` refuses to replace a file that appeared since the check above.
  writeFileSync(path, `${JSON.stringify(starterSettings(), null, 2)}\n`, { flag: 'wx' });
  return { path, written: true };
}
