import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { z } from 'zod';
import { STUDIO_DIR } from '../project-folder.js';
import {
  DEFAULT_HOOK_TIMEOUT_S,
  type LoadedSettings,
  type Settings,
  settingsSchema,
} from './schema.js';

/**
 * The name of a settings file, in the studio home folder and in a project's studio folder.
 */
export const SETTINGS_FILE = 'settings.json';

/**
 * The keys read only from the home settings, because a project made by someone else must never
 * set them:
 *
 * - keys that can run commands or send files off the machine (`share` can name a command, a
 *   folder or a bucket; `upload` posts files to a platform in the user's name);
 * - keys that decide who decides or how much may be spent (`gates`, `spend_caps`, `budget_usd`);
 * - the key that signs files in the user's name (`c2pa_signing`);
 * - the key that decides who can reach the studio page (`serve_host`).
 */
export const HOME_ONLY_KEYS = [
  'hooks',
  'keys_command',
  'reviewer_command',
  'share',
  'upload',
  'c2pa_signing',
  'gates',
  'spend_caps',
  'budget_usd',
  'serve_host',
] as const;

/**
 * A settings file that is not valid JSON or does not match the settings schema.
 */
export class SettingsError extends Error {
  /**
   * The path of the bad file.
   */
  readonly file: string;

  /**
   * Makes the error; the message starts with the file path.
   */
  constructor(file: string, message: string) {
    super(`${file}: ${message}`);
    this.name = 'SettingsError';
    this.file = file;
  }
}

/**
 * A settings key that was read but not used, and why.
 */
export interface SettingsWarning {
  /**
   * The file that set the key.
   */
  file: string;
  /**
   * The top-level key.
   */
  key: string;
  /**
   * Why the key was not used.
   */
  message: string;
}

/**
 * One layer that went into the merged settings. `path` is set for a layer read from a file.
 */
export interface SettingsSource {
  /**
   * The layer: the defaults that ship with the studio, the home settings, or the project settings.
   */
  layer: 'shipped' | 'home' | 'project';
  /**
   * The file of the layer.
   */
  path?: string;
}

/**
 * Where `loadSettings` reads from.
 */
export interface LoadSettingsOptions {
  /**
   * The project folder; its settings are `.my-creative-studio/settings.json`.
   */
  projectDir: string;
  /**
   * The studio home folder (see `studioHome`); its settings are `settings.json`.
   */
  home: string;
  /**
   * The defaults that ship with the studio, the lowest layer.
   */
  shippedDefaults?: Settings;
}

/**
 * What `loadSettings` returns: the merged settings, the layers used in order, and the keys it
 * did not use.
 */
export interface LoadedSettingsResult {
  /**
   * The merged settings.
   */
  settings: LoadedSettings;
  /**
   * The layers used, lowest first. A missing file is not listed.
   */
  sources: SettingsSource[];
  /**
   * The keys that were set but not used.
   */
  warnings: SettingsWarning[];
}

/**
 * Loads the settings with their precedence: shipped defaults, then the home `settings.json`, then
 * the project's `settings.json`. Objects merge key by key; other values replace. The home-only keys
 * (`HOME_ONLY_KEYS`) of a project file are not used and each gives a warning. A missing file is skipped. A file that is not valid JSON or does not match the schema
 * throws a SettingsError that names the file and the JSON path.
 */
export function loadSettings(options: LoadSettingsOptions): LoadedSettingsResult {
  const sources: SettingsSource[] = [{ layer: 'shipped' }];
  const warnings: SettingsWarning[] = [];
  let merged: Record<string, unknown> = {
    hook_timeout_s: DEFAULT_HOOK_TIMEOUT_S,
    ...options.shippedDefaults,
  };

  const homeFile = join(options.home, SETTINGS_FILE);
  const home = readSettingsFile(homeFile);
  if (home) {
    sources.push({ layer: 'home', path: homeFile });
    merged = mergeObjects(merged, home);
  }

  const projectFile = join(options.projectDir, STUDIO_DIR, SETTINGS_FILE);
  const project = readSettingsFile(projectFile);
  if (project) {
    sources.push({ layer: 'project', path: projectFile });
    const kept: Record<string, unknown> = { ...project };
    for (const key of HOME_ONLY_KEYS) {
      if (!(key in kept)) continue;
      delete kept[key];
      warnings.push({
        file: projectFile,
        key,
        message: `"${key}" is read only from the home settings (${homeFile}); the project value is ignored`,
      });
    }
    merged = mergeObjects(merged, kept);
  }

  return { settings: merged as LoadedSettings, sources, warnings };
}

/**
 * Reads and validates one settings file. A missing file returns undefined.
 */
export function readSettingsFile(file: string): Settings | undefined {
  if (!existsSync(file)) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new SettingsError(file, `not valid JSON: ${(error as Error).message}`);
  }
  const parsed = settingsSchema.safeParse(value);
  if (!parsed.success) {
    throw new SettingsError(file, parsed.error.issues.map(describeIssue).join('; '));
  }
  return parsed.data;
}

function jsonPath(path: readonly PropertyKey[]): string {
  return ['$', ...path.map(String)].join('.');
}

function describeIssue(issue: z.core.$ZodIssue): string {
  if (issue.code === 'unrecognized_keys') {
    return issue.keys
      .map((key) => `${jsonPath([...issue.path, key])}: unknown key "${key}"`)
      .join('; ');
  }
  return `${jsonPath(issue.path)}: ${issue.message}`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function mergeObjects(
  base: Record<string, unknown>,
  over: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(over)) {
    const current = result[key];
    result[key] =
      isPlainObject(current) && isPlainObject(value) ? mergeObjects(current, value) : value;
  }
  return result;
}
