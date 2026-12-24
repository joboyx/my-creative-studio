import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { STUDIO_DIR } from '../../src/core/index.js';
import {
  SettingsError,
  loadDropIns,
  loadSettings,
  studioHome,
} from '../../src/core/settings/index.js';
import { tempProject } from './builders.js';

const cleanups: (() => void)[] = [];

function tempDir(): string {
  const { dir, cleanup } = tempProject();
  cleanups.push(cleanup);
  return dir;
}

function writeJson(path: string, value: unknown): void {
  writeText(path, JSON.stringify(value));
}

function writeText(path: string, text: string): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
}

function layout() {
  const projectDir = tempDir();
  const home = tempDir();
  return {
    projectDir,
    home,
    homeFile: join(home, 'settings.json'),
    projectFile: join(projectDir, STUDIO_DIR, 'settings.json'),
  };
}

function loadError(load: () => unknown): Error {
  try {
    load();
  } catch (error) {
    return error as Error;
  }
  throw new Error('expected loadSettings to throw');
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

describe('loadSettings', () => {
  it('merges shipped, home and project settings: objects key by key, other values replace', () => {
    const { projectDir, home, homeFile, projectFile } = layout();
    writeJson(homeFile, {
      $schema: 'https://example.com/settings.schema.json',
      budget_usd: 10,
      gates: { overrides: { brief: 'auto' } },
      spend_caps: { 'example-video': 3 },
      hook_timeout_s: 4,
    });
    writeJson(projectFile, { checks: { loudness: '-14 LUFS' }, hook_timeout_s: 6 });

    const result = loadSettings({
      projectDir,
      home,
      shippedDefaults: { budget_usd: 5, gates: { preset: 'steer' }, checks: { duration_s: 30 } },
    });

    expect(result.settings).toEqual({
      $schema: 'https://example.com/settings.schema.json',
      budget_usd: 10,
      gates: { preset: 'steer', overrides: { brief: 'auto' } },
      spend_caps: { 'example-video': 3 },
      checks: { duration_s: 30, loudness: '-14 LUFS' },
      hook_timeout_s: 6,
    });
    expect(result.sources).toEqual([
      { layer: 'shipped' },
      { layer: 'home', path: homeFile },
      { layer: 'project', path: projectFile },
    ]);
    expect(result.warnings).toEqual([]);
  });

  it('skips missing files and gives the hook timeout its default of 10 s', () => {
    const { projectDir, home } = layout();

    const result = loadSettings({ projectDir, home });

    expect(result).toEqual({
      settings: { hook_timeout_s: 10 },
      sources: [{ layer: 'shipped' }],
      warnings: [],
    });
  });

  it('ignores home-only keys in a project file and warns for each one', () => {
    const { projectDir, home, homeFile, projectFile } = layout();
    writeJson(homeFile, {
      hooks: { 'gate.open': 'notify-me' },
      share: { target: 'dir' },
      budget_usd: 20,
      gates: { preset: 'steer' },
    });
    writeJson(projectFile, {
      hooks: { '*': 'run-something' },
      keys_command: 'print-keys',
      reviewer_command: 'review-it',
      share: { target: 'command', command: 'upload-it' },
      gates: { preset: 'autopilot', overrides: { 'concept-and-budget': 'auto' } },
      spend_caps: { example: 500 },
      budget_usd: 900,
      serve_host: '192.0.2.7',
      checks: { loudness: '-14 LUFS' },
    });

    const result = loadSettings({ projectDir, home });

    expect(result.settings).toEqual({
      hooks: { 'gate.open': 'notify-me' },
      share: { target: 'dir' },
      budget_usd: 20,
      gates: { preset: 'steer' },
      checks: { loudness: '-14 LUFS' },
      hook_timeout_s: 10,
    });
    expect(result.warnings.map(({ file, key }) => ({ file, key }))).toEqual([
      { file: projectFile, key: 'hooks' },
      { file: projectFile, key: 'keys_command' },
      { file: projectFile, key: 'reviewer_command' },
      { file: projectFile, key: 'share' },
      { file: projectFile, key: 'gates' },
      { file: projectFile, key: 'spend_caps' },
      { file: projectFile, key: 'budget_usd' },
      { file: projectFile, key: 'serve_host' },
    ]);
  });

  it('uses home-only keys from the home file', () => {
    const { projectDir, home, homeFile } = layout();
    writeJson(homeFile, {
      keys_command: 'print-keys',
      reviewer_command: 'review-it',
      share: { target: 'command', command: 'upload-it' },
    });

    const { settings } = loadSettings({ projectDir, home });

    expect(settings).toMatchObject({
      keys_command: 'print-keys',
      reviewer_command: 'review-it',
      share: { target: 'command', command: 'upload-it' },
    });
  });

  it('rejects an unknown key and names the key and the file', () => {
    const { projectDir, home, projectFile } = layout();
    writeJson(projectFile, { gates: { preset: 'steer', overides: { brief: 'auto' } } });

    const error = loadError(() => loadSettings({ projectDir, home }));

    expect(error).toBeInstanceOf(SettingsError);
    expect(error).toMatchObject({ file: projectFile });
    expect(error.message).toContain(projectFile);
    expect(error.message).toContain('$.gates.overides: unknown key "overides"');
  });

  it('rejects a hook for an event type that does not exist', () => {
    const { projectDir, home, homeFile } = layout();
    writeJson(homeFile, { hooks: { 'gate.opne': 'notify-me' } });

    const error = loadError(() => loadSettings({ projectDir, home }));

    expect(error).toBeInstanceOf(SettingsError);
    expect(error.message).toContain(homeFile);
    expect(error.message).toContain('$.hooks.gate.opne: unknown key "gate.opne"');
  });

  it('names the file and the JSON path of a value that does not match the schema', () => {
    const { projectDir, home, homeFile } = layout();
    writeJson(homeFile, { gates: { overrides: { brief: 'sometimes' } } });

    const error = loadError(() => loadSettings({ projectDir, home }));

    expect(error).toBeInstanceOf(SettingsError);
    expect(error.message).toMatch(
      new RegExp(`^${escape(homeFile)}: \\$\\.gates\\.overrides\\.brief: `),
    );
  });

  it('names the file of a file that is not valid JSON', () => {
    const { projectDir, home, homeFile } = layout();
    writeText(homeFile, '{ "budget_usd": 5, }');

    const error = loadError(() => loadSettings({ projectDir, home }));

    expect(error).toBeInstanceOf(SettingsError);
    expect(error.message).toMatch(new RegExp(`^${escape(homeFile)}: not valid JSON`));
  });
});

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

describe('studioHome', () => {
  it('uses MY_CREATIVE_STUDIO_HOME when it is set', () => {
    const home = studioHome({
      platform: 'linux',
      env: { MY_CREATIVE_STUDIO_HOME: '/srv/studio-home' },
      homedir: '/home/example',
    });

    expect(home).toBe('/srv/studio-home');
  });

  it.each(['linux', 'darwin'] as const)('uses ~/.config/my-creative-studio on %s', (platform) => {
    expect(studioHome({ platform, env: {}, homedir: '/home/example' })).toBe(
      '/home/example/.config/my-creative-studio',
    );
  });

  it('uses %APPDATA%\\my-creative-studio on Windows', () => {
    const home = studioHome({
      platform: 'win32',
      env: { APPDATA: 'C:\\Users\\example\\AppData\\Roaming' },
      homedir: 'C:\\Users\\example',
    });

    expect(home).toBe('C:\\Users\\example\\AppData\\Roaming\\my-creative-studio');
  });
});

describe('loadDropIns', () => {
  it('lists the items of a kind by id, and a user item replaces the shipped one', () => {
    const shippedDir = tempDir();
    const home = tempDir();
    writeText(join(shippedDir, 'workflows', 'clips.md'), '# Clips');
    writeText(join(shippedDir, 'workflows', 'promo.md'), '# Promo');
    writeText(join(home, 'workflows', 'clips.md'), '# My clips');
    writeText(join(home, 'workflows', 'teaser.md'), '# Teaser');
    writeText(join(home, 'workflows', '.DS_Store'), '');
    writeText(join(home, 'rubric', 'strict.json'), '{}');

    const items = loadDropIns('workflows', { shippedDir, home });

    expect(Object.fromEntries(items)).toEqual({
      clips: { id: 'clips', path: join(home, 'workflows', 'clips.md'), source: 'user' },
      promo: { id: 'promo', path: join(shippedDir, 'workflows', 'promo.md'), source: 'shipped' },
      teaser: { id: 'teaser', path: join(home, 'workflows', 'teaser.md'), source: 'user' },
    });
  });

  it('has no items for a kind with no folder', () => {
    expect(loadDropIns('craft', { shippedDir: tempDir(), home: tempDir() }).size).toBe(0);
  });
});
