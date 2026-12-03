import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type DoctorCheck, doctorExitCode, runDoctor } from '../../src/core/doctor/checks.js';
import { STUDIO_DIR } from '../../src/core/index.js';
import { tempProject } from './builders.js';
import { type FakeMachine, encoderListing, fakeProbe } from './fake-probe.js';

const cleanups: (() => void)[] = [];

function tempDir(): string {
  const { dir, cleanup } = tempProject();
  cleanups.push(cleanup);
  return dir;
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const FFMPEG = 'ffmpeg version 7.1 Copyright (c) 2000-2024 the FFmpeg developers';
const FFPROBE = 'ffprobe version 7.1 Copyright (c) 2007-2024 the FFmpeg developers';

function doctor(machine: FakeMachine, home = tempDir(), projectDir = tempDir()) {
  const probe = fakeProbe({
    ...machine,
    env: { MY_CREATIVE_STUDIO_HOME: home, ...machine.env },
  });
  const checks = runDoctor({ probe, projectDir });
  const byId = (id: string): DoctorCheck => {
    const check = checks.find((c) => c.id === id);
    if (check === undefined) throw new Error(`no check ${id}`);
    return check;
  };
  return { checks, byId, exitCode: doctorExitCode(checks) };
}

describe('runDoctor', () => {
  it('passes a Mac with ffmpeg and lists its VideoToolbox encoders', () => {
    const { byId, exitCode } = doctor({
      platform: 'darwin',
      tools: { ffmpeg: FFMPEG, ffprobe: FFPROBE, uv: 'uv 0.5.1' },
      encoders: encoderListing(['h264_videotoolbox', 'hevc_videotoolbox']),
    });

    expect(exitCode).toBe(0);
    expect(byId('ffmpeg')).toMatchObject({ status: 'ok', found: 'ffmpeg version 7.1', fix: null });
    expect(byId('uv')).toMatchObject({ status: 'ok', found: 'uv 0.5.1' });
    expect(byId('hardware-encoders')).toMatchObject({
      status: 'ok',
      found: 'listed by ffmpeg: h264_videotoolbox, hevc_videotoolbox',
    });
  });

  it('shows the hardware encoder that passed its test encode, else libx264 and why', () => {
    const tools = { ffmpeg: FFMPEG, ffprobe: FFPROBE };
    const mac = doctor({ arch: 'arm64', tools, encoders: encoderListing(['h264_videotoolbox']) });
    const broken = doctor({
      platform: 'linux',
      tools,
      encoders: encoderListing(['h264_nvenc', 'h264_vaapi']),
      failingEncoders: {
        h264_nvenc: 'Cannot load libcuda.so.1',
        h264_vaapi: 'No VA display found for device /dev/dri/renderD128.',
      },
    });
    const forced = doctor({
      tools,
      encoders: encoderListing(['h264_videotoolbox']),
      env: { MYCS_HW_VIDEO: '0' },
    });

    expect(mac.byId('video-encoder')).toMatchObject({
      status: 'ok',
      found: 'h264_videotoolbox (its test encode works)',
    });
    expect(broken.byId('video-encoder')).toMatchObject({
      status: 'warn',
      found:
        'libx264 (software): the hardware encoders failed their test encode: h264_nvenc, h264_vaapi',
    });
    expect(forced.byId('video-encoder')).toMatchObject({
      status: 'ok',
      found: 'libx264 (software): MYCS_HW_VIDEO=0 is set',
      fix: null,
    });
  });

  it('reports c2patool when it is on PATH, and the skip and the install when it is not', () => {
    const labelled = doctor({ tools: { c2patool: 'c2patool 0.29.0' } });
    const plain = doctor({ platform: 'darwin', tools: { ffmpeg: FFMPEG, ffprobe: FFPROBE } });

    expect(labelled.byId('c2patool')).toMatchObject({ status: 'ok', found: 'c2patool 0.29.0' });
    expect(plain.byId('c2patool')).toMatchObject({
      status: 'warn',
      found: 'not found on PATH: delivered files get no C2PA label (the skip is recorded)',
      fix: 'brew install c2patool',
    });
    expect(plain.exitCode).toBe(0);
  });

  it('shows the device the model tools run on: an Apple GPU, an NVIDIA GPU, or the CPU', () => {
    const mac = doctor({ platform: 'darwin', arch: 'arm64' });
    const nvidia = doctor({ platform: 'linux', nvidia: 'GPU 0: NVIDIA L4 (UUID: GPU-1)\n' });
    const plain = doctor({ platform: 'linux' });

    expect(mac.byId('device')).toMatchObject({
      status: 'ok',
      found: 'Apple GPU (mps), for stem separation (found: mps, cpu)',
    });
    expect(nvidia.byId('device').found).toBe(
      'NVIDIA GPU (cuda), for stem separation (found: cuda, cpu)',
    );
    expect(plain.byId('device')).toMatchObject({
      status: 'ok',
      found: 'CPU only: no NVIDIA or Apple GPU found, so stem separation runs on the CPU (slower)',
    });
  });

  it('fails Windows without ffmpeg and gives winget commands', () => {
    const { byId, exitCode } = doctor({ platform: 'win32' });

    expect(exitCode).toBe(1);
    expect(byId('ffmpeg')).toMatchObject({
      status: 'missing',
      found: 'not found on PATH',
      fix: 'winget install --id Gyan.FFmpeg -e',
    });
    expect(byId('ffprobe')).toMatchObject({ status: 'missing' });
    expect(byId('uv')).toMatchObject({
      status: 'warn',
      fix: 'winget install --id astral-sh.uv -e',
    });
    expect(byId('hardware-encoders')).toMatchObject({
      status: 'warn',
      found: 'not checked: ffmpeg not found',
    });
  });

  it.each([
    ['Ubuntu', 'NAME="Ubuntu"\nID=ubuntu\nID_LIKE=debian\n', 'sudo apt install ffmpeg'],
    ['a Debian derivative', 'ID=linuxmint\nID_LIKE="ubuntu debian"\n', 'sudo apt install ffmpeg'],
    [
      'another Linux',
      'ID=arch\n',
      'Install ffmpeg (it includes ffprobe) with your package manager',
    ],
  ])('gives %s the matching ffmpeg hint', (_name, osRelease, hint) => {
    const { byId } = doctor({ platform: 'linux', osRelease });

    expect(byId('ffmpeg').fix).toContain(hint);
    expect(byId('uv').fix).toBe('curl -LsSf https://astral.sh/uv/install.sh | sh');
  });

  it('lists NVENC on a Linux machine and fails a Node older than 22.12', () => {
    const { byId, exitCode } = doctor({
      platform: 'linux',
      nodeVersion: '22.11.0',
      tools: { ffmpeg: FFMPEG, ffprobe: FFPROBE },
      encoders: encoderListing(['h264_nvenc', 'hevc_nvenc']),
    });

    expect(exitCode).toBe(1);
    expect(byId('node')).toMatchObject({ status: 'missing', found: 'v22.11.0' });
    expect(byId('hardware-encoders').found).toBe('listed by ffmpeg: h264_nvenc, hevc_nvenc');
  });

  it('reports provider keys as set or unset by name only', () => {
    const { byId } = doctor({ env: { FAL_KEY: 'fal-example-value', OPENAI_API_KEY: '' } });

    expect(byId('provider-keys')).toMatchObject({
      status: 'ok',
      found:
        'set: FAL_KEY; unset: REPLICATE_API_TOKEN, ELEVENLABS_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY',
    });
  });

  it('shows hook keys and keys_command as configured, never their commands', () => {
    const home = tempDir();
    writeFileSync(
      join(home, 'settings.json'),
      JSON.stringify({
        hooks: { 'gate.open': 'notify-me --token example-hook-token', 'run.end': 'save-it' },
        keys_command: 'vault-read --secret example-vault-ref',
      }),
    );

    const { checks, byId } = doctor({}, home);

    expect(byId('settings')).toMatchObject({ status: 'ok', found: join(home, 'settings.json') });
    expect(byId('hooks').found).toBe('2 (gate.open, run.end)');
    expect(byId('keys-command').found).toBe('configured');
    expect(byId('provider-keys').status).toBe('ok');
    const text = JSON.stringify(checks);
    for (const secret of ['example-hook-token', 'save-it', 'example-vault-ref']) {
      expect(text).not.toContain(secret);
    }
  });

  it('fails on a home settings file that does not load', () => {
    const home = tempDir();
    writeFileSync(join(home, 'settings.json'), '{ not json');

    const { byId, exitCode } = doctor({ tools: { ffmpeg: FFMPEG, ffprobe: FFPROBE } }, home);

    expect(exitCode).toBe(1);
    expect(byId('settings')).toMatchObject({ status: 'missing' });
    expect(byId('settings').found).toContain('not valid JSON');
    expect(byId('hooks').found).toBe('not checked: settings.json does not load');
  });

  it('warns about home-only keys in the project settings', () => {
    const projectDir = tempDir();
    mkdirSync(join(projectDir, STUDIO_DIR));
    writeFileSync(
      join(projectDir, STUDIO_DIR, 'settings.json'),
      JSON.stringify({ hooks: { '*': 'project-hook' } }),
    );

    const { byId } = doctor({}, tempDir(), projectDir);

    expect(byId('settings').status).toBe('warn');
    expect(byId('settings').found).toContain('"hooks" is read only from the home settings');
    expect(byId('hooks').found).toBe('none');
  });

  it('points a machine with no studio home to mycs setup', () => {
    const home = join(tempDir(), 'not-yet');

    const { byId } = doctor({}, home);

    expect(byId('home')).toMatchObject({ status: 'warn', fix: 'mycs setup' });
  });
});
