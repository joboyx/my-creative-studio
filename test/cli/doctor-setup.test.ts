import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Command } from 'commander';
import { afterEach, describe, expect, it } from 'vitest';
import { registerDoctor } from '../../src/cli/commands/doctor.js';
import { registerSetup } from '../../src/cli/commands/setup.js';
import { loadSettings } from '../../src/core/index.js';
import { MOTION_PACKAGES, REMOTION_VERSION } from '../../src/tools/motion/cache.js';
import { tempProject } from '../core/builders.js';
import { type FakeMachine, encoderListing, fakeProbe } from '../core/fake-probe.js';
import { shippedTools } from '../core/registry.js';
import { runCommand } from './harness.js';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const cleanups: (() => void)[] = [];

function tempDir(): string {
  const { dir, cleanup } = tempProject();
  cleanups.push(cleanup);
  return dir;
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const READY_MAC: FakeMachine = {
  platform: 'darwin',
  tools: { ffmpeg: 'ffmpeg version 7.1', ffprobe: 'ffprobe version 7.1', uv: 'uv 0.5.1' },
  encoders: encoderListing(['h264_videotoolbox']),
};

function machine(base: FakeMachine, home: string) {
  const probe = fakeProbe({ ...base, env: { ...base.env, MY_CREATIVE_STUDIO_HOME: home } });
  return {
    doctor: (program: Command) => registerDoctor(program, { tools: shippedTools(), probe }),
    setup: (program: Command) => registerSetup(program, { tools: shippedTools(), probe }),
  };
}

describe('mycs doctor', () => {
  it('exits 1 on Windows without ffmpeg and prints the winget fix under the failing line', async () => {
    const { doctor } = machine({ platform: 'win32' }, tempDir());

    const result = await runCommand(doctor, ['doctor', '--project', tempDir()]);

    expect(result.exitCode).toBe(1);
    const lines = result.stdout.split('\n');
    const ffmpeg = lines.findIndex((line) => line.startsWith('✗ ffmpeg: not found; disables '));
    expect(lines[ffmpeg - 2]).toBe('Required:');
    expect(lines[ffmpeg + 1]).toBe('    fix: winget install --id Gyan.FFmpeg -e');
    expect(JSON.parse(result.stderr)).toEqual({
      error: 'missing: ffmpeg, ffprobe',
      hint: 'run mycs setup for install commands',
    });
  });

  it('reports the motion cache: not installed, with the install command and the licence, and no fix line', async () => {
    const home = tempDir();
    const { doctor } = machine(READY_MAC, home);

    const result = await runCommand(doctor, ['doctor', '--project', tempDir()]);

    expect(result.exitCode).toBe(0);
    const lines = result.stdout.split('\n');
    const at = lines.findIndex((line) => line.startsWith('! Remotion (motion): not installed in'));
    expect(lines[at]).toContain(join(home, 'cache', 'remotion'));
    expect(lines[at]).toContain('mycs motion install adds it on demand');
    expect(lines[at]).toContain('companies of up to 3 people');
    expect(lines[at + 1]?.startsWith('    fix:')).toBe(false);
  });

  it('reports an installed motion cache with its version', async () => {
    const cache = tempDir();
    for (const [name, version] of Object.entries(MOTION_PACKAGES)) {
      const folder = join(cache, 'node_modules', ...name.split('/'));
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, 'package.json'), JSON.stringify({ name, version }));
    }
    const { doctor } = machine({ ...READY_MAC, env: { MYCS_REMOTION_DIR: cache } }, tempDir());

    const result = await runCommand(doctor, ['doctor', '--json', '--project', tempDir()]);

    const checks = JSON.parse(result.stdout) as { id: string; status: string; found: string }[];
    expect(checks.find((check) => check.id === 'remotion')).toMatchObject({
      status: 'ok',
      found: expect.stringMatching(new RegExp(`^${REMOTION_VERSION} in `)),
    });
  });

  it('exits 0 on a ready Mac and prints the checks as JSON', async () => {
    const { doctor } = machine(READY_MAC, tempDir());

    const result = await runCommand(doctor, ['doctor', '--json', '--project', tempDir()]);

    expect(result.exitCode).toBe(0);
    const checks = JSON.parse(result.stdout) as { id: string; status: string }[];
    expect(checks.find((check) => check.id === 'ffmpeg')?.status).toBe('ok');
  });

  it('never prints a provider key value', async () => {
    const values = { FAL_KEY: 'fal-example-1234', GEMINI_API_KEY: 'gm-example-5678' };
    const { doctor } = machine({ ...READY_MAC, env: values }, tempDir());

    const text = await runCommand(doctor, ['doctor', '--project', tempDir()]);
    const json = await runCommand(doctor, ['doctor', '--json', '--project', tempDir()]);

    expect(text.stdout).toContain('Provider keys: set: FAL_KEY, GEMINI_API_KEY');
    for (const output of [text.stdout, json.stdout]) {
      for (const value of Object.values(values)) {
        expect(output).not.toContain(value);
        expect(output).not.toContain(value.slice(-4));
      }
    }
  });
});

describe('mycs setup', () => {
  it('writes a starter settings file that loads and points at the installed schema', async () => {
    const home = join(tempDir(), 'studio-home');
    const { setup } = machine(READY_MAC, home);

    const result = await runCommand(setup, ['setup', '--yes']);

    const file = join(home, 'settings.json');
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain(`Settings: wrote a starter ${file}`);
    expect(result.stdout).toContain(`Studio home: ${home}`);
    const loaded = loadSettings({ projectDir: tempDir(), home });
    expect(loaded.sources).toContainEqual({ layer: 'home', path: file });
    expect(loaded.settings).toMatchObject({
      gates: { preset: 'checkpoints' },
      spend_caps: {},
      hooks: {},
    });
    // A budget is the user's decision, and the agent may run setup: the starter file has none.
    expect(loaded.settings.budget_usd).toBeUndefined();
    expect(loaded.settings.$schema).toBe('./settings.schema.json');
    expect(readFileSync(join(home, 'settings.schema.json'), 'utf8')).toBe(
      readFileSync(join(repoRoot, 'schemas', 'settings.schema.json'), 'utf8'),
    );
  });

  it('refreshes the schema copy in the studio home on each run', async () => {
    const home = tempDir();
    const { setup } = machine(READY_MAC, home);
    await runCommand(setup, ['setup', '--yes']);
    writeFileSync(join(home, 'settings.schema.json'), '{}');

    await runCommand(setup, ['setup', '--yes']);

    expect(readFileSync(join(home, 'settings.schema.json'), 'utf8')).toBe(
      readFileSync(join(repoRoot, 'schemas', 'settings.schema.json'), 'utf8'),
    );
  });

  it('writes the settings with --json only when --yes is given', async () => {
    const home = tempDir();
    const { setup } = machine(READY_MAC, home);
    const file = join(home, 'settings.json');

    const dry = await runCommand(setup, ['setup', '--json']);
    expect(JSON.parse(dry.stdout)).toMatchObject({ settings_path: file, written: false });
    expect(existsSync(file)).toBe(false);

    const wet = await runCommand(setup, ['setup', '--json', '--yes']);
    expect(JSON.parse(wet.stdout)).toMatchObject({ settings_path: file, written: true });
    expect(existsSync(file)).toBe(true);
  });

  it('says the starter settings hold no budget, so each run is free until the user gives it one', async () => {
    const home = tempDir();
    const { setup } = machine(READY_MAC, home);

    const result = await runCommand(setup, ['setup', '--yes']);

    expect(result.stdout).toContain(
      `Settings: wrote a starter ${join(home, 'settings.json')} with no budget: each run is free ($0) until you give it one. To give every run the same budget, set budget_usd there yourself.`,
    );
  });

  it('leaves an existing settings file as it is', async () => {
    const home = tempDir();
    const file = join(home, 'settings.json');
    const { setup } = machine(READY_MAC, home);
    await runCommand(setup, ['setup', '--yes']);
    writeFileSync(file, '{ "budget_usd": 99 }\n');

    const result = await runCommand(setup, ['setup', '--yes']);

    expect(readFileSync(file, 'utf8')).toBe('{ "budget_usd": 99 }\n');
    expect(result.stdout).toContain(`Settings: ${file} exists; setup leaves it as it is.`);
  });

  it('keeps its video encoder test in the studio home cache; the doctor keeps none', async () => {
    const doctorHome = tempDir();
    await runCommand(machine(READY_MAC, doctorHome).doctor, ['doctor', '--project', tempDir()]);
    expect(existsSync(join(doctorHome, 'cache', 'video-encoders.json'))).toBe(false);

    const home = tempDir();
    await runCommand(machine(READY_MAC, home).setup, ['setup', '--yes']);

    expect(
      JSON.parse(readFileSync(join(home, 'cache', 'video-encoders.json'), 'utf8')),
    ).toMatchObject({
      ffmpeg: 'ffmpeg version 7.1',
      platform: 'darwin',
    });
  });

  it('prints each install command once for a Windows machine without ffmpeg and exits 1', async () => {
    const home = tempDir();
    const { setup } = machine({ platform: 'win32' }, home);

    const result = await runCommand(setup, ['setup', '--yes']);

    expect(result.exitCode).toBe(1);
    const block = result.stdout.split('To add what is missing, run:\n')[1]?.split('\n\n')[0];
    expect(block?.split('\n')).toEqual([
      '  winget install --id Gyan.FFmpeg -e',
      '  winget install --id astral-sh.uv -e',
      '  winget install --id BlenderFoundation.Blender -e, then put blender.exe on PATH or set MYCS_BLENDER to its path',
      '  Download c2patool from https://github.com/contentauth/c2pa-rs/releases and put it on PATH (or cargo install c2patool)',
      '  winget install --id Cloudflare.cloudflared -e',
      '  winget install --id Tailscale.Tailscale -e, sign in, and allow Funnel for this device (https://tailscale.com/kb/1223/funnel)',
      '  winget install --id OpenJS.NodeJS.LTS -e',
      '  Set a provider key in the environment, or set keys_command in ' +
        join(home, 'settings.json'),
    ]);
    expect(existsSync(join(home, 'settings.json'))).toBe(true);
  });
});
