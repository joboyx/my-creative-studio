import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type DoctorCheck,
  doctorExitCode,
  doctorLines,
  runDoctor,
} from '../../src/core/doctor/checks.js';
import type { SystemProbe } from '../../src/core/doctor/probe.js';
import { REQUIREMENTS } from '../../src/core/doctor/requirements.js';
import { STUDIO_DIR } from '../../src/core/index.js';
import { tempProject } from './builders.js';
import { type FakeMachine, encoderListing, fakeProbe } from './fake-probe.js';
import { shippedTools } from './registry.js';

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
const MAC_BLENDER = '/Applications/Blender.app/Contents/MacOS/Blender';
const HF_HUB = '/home/example/.cache/huggingface/hub';

function doctor(machine: FakeMachine, home = tempDir(), projectDir = tempDir()) {
  const probe = fakeProbe({
    ...machine,
    env: { MY_CREATIVE_STUDIO_HOME: home, ...machine.env },
  });
  const checks = runDoctor({ probe, projectDir, tools: shippedTools() });
  const byId = (id: string): DoctorCheck & Record<string, unknown> => {
    const check = checks.find((c) => c.id === id);
    if (check === undefined) throw new Error(`no check ${id}`);
    return check as DoctorCheck & Record<string, unknown>;
  };
  return { checks, byId, exitCode: doctorExitCode(checks) };
}

describe('runDoctor: requirements', () => {
  it('lists every declared requirement, required ones first', () => {
    const { checks } = doctor({});

    const ids = checks.map((check) => check.id);
    expect(ids.slice(0, REQUIREMENTS.length)).toEqual([
      'node',
      'ffmpeg',
      'ffprobe',
      'uv',
      'blender',
      'c2patool',
      'cloudflared',
      'tailscale',
      'npm',
      'xmllint',
      'fcpxml-dtd',
      'opentimelineio',
      'swiftc',
      'vision-subjects',
      'remotion',
      'whisper-small',
      'whisper-turbo-mlx',
      'clip-vit-b32',
      'rembg-isnet',
      'real-esrgan',
      'demucs-htdemucs',
    ]);
  });

  it('on macOS: finds Blender in its app bundle but too old, c2patool missing, one model downloaded', () => {
    const { byId, exitCode } = doctor({
      platform: 'darwin',
      tools: {
        ffmpeg: FFMPEG,
        ffprobe: FFPROBE,
        uv: 'uv 0.5.1 (Homebrew 2026-01-01)',
        [MAC_BLENDER]: 'Blender 3.4.1\n\tbuild date: 2023-01-01',
        tailscale: '1.90.1\n  tailscale commit: 0000000',
        npm: '10.9.0',
      },
      files: [join(HF_HUB, 'models--Systran--faster-whisper-small')],
    });

    expect(exitCode).toBe(0);
    expect(byId('ffmpeg')).toMatchObject({
      status: 'ok',
      state: 'found',
      version: '7.1',
      found: '7.1',
      group: 'required',
      fix: null,
    });
    expect(byId('uv')).toMatchObject({ status: 'ok', found: '0.5.1', group: 'optional' });
    expect(byId('blender')).toMatchObject({
      status: 'warn',
      state: 'too_old',
      version: '3.4.1',
      found: `3.4.1 (${MAC_BLENDER}): too old, needs 3.6 or later; disables scene3d.build, scene3d.render, scene3d.still`,
      fix: 'brew install --cask blender (or download it from https://www.blender.org/download/); a Blender.app elsewhere: set MYCS_BLENDER to its Contents/MacOS/Blender',
      needed_by: ['scene3d.build', 'scene3d.render', 'scene3d.still'],
    });
    expect(byId('c2patool')).toMatchObject({
      status: 'warn',
      state: 'missing',
      found:
        'not found; delivered files get no C2PA label and the skip is recorded (deliver.file, deliver.platform)',
      fix: 'brew install c2patool',
      needed_by: [],
      optional_for: ['deliver.file', 'deliver.platform'],
    });
    expect(byId('cloudflared')).toMatchObject({
      status: 'warn',
      found: 'not found; disables mycs share quick',
      fix: 'brew install cloudflared',
    });
    expect(byId('tailscale')).toMatchObject({
      status: 'ok',
      found: '1.90.1',
      needed_by: ['mycs share quick --tunnel tailscale'],
    });
    expect(byId('npm')).toMatchObject({ status: 'ok', needed_by: ['mycs motion install'] });
    expect(byId('whisper-small')).toMatchObject({
      status: 'ok',
      state: 'found',
      group: 'models',
      found: `downloaded (${join(HF_HUB, 'models--Systran--faster-whisper-small')})`,
      needed_by: ['speech.transcribe'],
    });
    expect(byId('clip-vit-b32')).toMatchObject({
      status: 'ok',
      state: 'on_first_use',
      found: 'downloads on first use (about 150 MB)',
      needed_by: ['video.search'],
    });
  });

  it('on Linux: uv missing disables its tools; models follow HF_HOME; Blender on PATH', () => {
    const { byId, exitCode } = doctor({
      platform: 'linux',
      osRelease: 'ID=ubuntu\nID_LIKE=debian\n',
      tools: {
        ffmpeg: FFMPEG,
        ffprobe: FFPROBE,
        blender: 'Blender 4.2.3 LTS',
        cloudflared: 'cloudflared version 2025.11.1 (built 2025-11-20-1200 UTC)',
      },
      env: { HF_HOME: '/data/hf' },
      files: [join('/data/hf', 'hub', 'models--Xenova--clip-vit-base-patch32')],
    });

    expect(exitCode).toBe(0);
    expect(byId('uv')).toMatchObject({
      status: 'warn',
      state: 'missing',
      found:
        'not found; disables audio.beats, audio.separate, image.cutout, image.upscale, speech.transcribe, video.reframe, video.search; the face and lip-sync checks stay not_run, and there is no search for sound effects, memes and music (avatar.generate, source.get, source.search, video.lipsync)',
      fix: 'curl -LsSf https://astral.sh/uv/install.sh | sh',
    });
    expect(byId('blender')).toMatchObject({
      status: 'ok',
      found: "4.2.3; renders on the GPU: Eevee on Blender's GPU backend (OpenGL or Vulkan)",
    });
    expect(byId('cloudflared')).toMatchObject({ status: 'ok', found: '2025.11.1' });
    expect(byId('tailscale')).toMatchObject({
      status: 'warn',
      fix: 'curl -fsSL https://tailscale.com/install.sh | sh, sign in, and allow Funnel for this device (https://tailscale.com/kb/1223/funnel)',
    });
    // The model caches are paths of the machine the doctor runs on, so they use its separator.
    expect(byId('clip-vit-b32').found).toBe(
      `downloaded (${join('/data/hf', 'hub', 'models--Xenova--clip-vit-base-patch32')})`,
    );
    expect(byId('demucs-htdemucs')).toMatchObject({
      state: 'on_first_use',
      found: 'downloads on first use (about 80 MB)',
      needed_by: ['audio.separate'],
    });
  });

  it('on Windows: fails on a Node that is too old and a missing ffmpeg, finds npm.cmd', () => {
    const { byId, exitCode } = doctor({
      platform: 'win32',
      nodeVersion: '22.11.0',
      tools: { 'npm.cmd': '10.9.0' },
    });

    expect(exitCode).toBe(1);
    expect(byId('node')).toMatchObject({
      status: 'missing',
      state: 'too_old',
      found: '22.11.0: too old, needs 22.12 or later; disables every mycs command',
      fix: 'winget install --id OpenJS.NodeJS.LTS -e',
    });
    expect(byId('ffmpeg')).toMatchObject({
      status: 'missing',
      state: 'missing',
      found:
        'not found; disables audio.beats, audio.clean, audio.mix, audio.separate, avatar.generate, captions.burn, captions.make, deliver.file and 26 more (mycs doctor --json lists them); runs with less (source.get)',
      fix: 'winget install --id Gyan.FFmpeg -e',
      needed_by: [
        'audio.beats',
        'audio.clean',
        'audio.mix',
        'audio.separate',
        'avatar.generate',
        'captions.burn',
        'captions.make',
        'deliver.file',
        'deliver.platform',
        'design.render',
        'frames.contact',
        'image.crop',
        'image.cutout',
        'image.edit',
        'image.format',
        'image.generate',
        'image.upscale',
        'motion.render',
        'music.generate',
        'scene.detect',
        'scene3d.render',
        'scene3d.still',
        'sfx.generate',
        'speech.design',
        'speech.dub',
        'speech.generate',
        'video.assemble',
        'video.cut',
        'video.generate',
        'video.lipsync',
        'video.probe',
        'video.reframe',
        'video.search',
        'video.zoom',
      ],
    });
    expect(byId('ffprobe')).toMatchObject({ status: 'missing' });
    expect(byId('npm')).toMatchObject({ status: 'ok', found: '10.9.0 (npm.cmd)' });
    expect(byId('uv')).toMatchObject({
      status: 'warn',
      fix: 'winget install --id astral-sh.uv -e',
    });
    expect(byId('c2patool').fix).toBe(
      'Download c2patool from https://github.com/contentauth/c2pa-rs/releases and put it on PATH (or cargo install c2patool)',
    );
    expect(byId('hardware-encoders')).toMatchObject({
      status: 'warn',
      found: 'not checked: ffmpeg not found',
      requirement: 'ffmpeg',
    });
  });

  it.each([
    ['Ubuntu', 'NAME="Ubuntu"\nID=ubuntu\nID_LIKE=debian\n', 'sudo apt install ffmpeg'],
    ['a Debian derivative', 'ID=linuxmint\nID_LIKE="ubuntu debian"\n', 'sudo apt install ffmpeg'],
    [
      'another Linux',
      'ID=arch\n',
      'Install ffmpeg (it includes ffprobe) with your package manager: https://ffmpeg.org/download.html',
    ],
  ])('gives %s the matching ffmpeg hint', (_name, osRelease, hint) => {
    const { byId } = doctor({ platform: 'linux', osRelease });

    expect(byId('ffmpeg').fix).toBe(hint);
    expect(byId('uv').fix).toBe('curl -LsSf https://astral.sh/uv/install.sh | sh');
  });

  it('starts swiftc only on macOS, where Apple Vision runs', () => {
    const swift = 'Swift version 6.1.2 (swift-6.1.2-RELEASE)';
    const started: string[] = [];
    const watched = (platform: NodeJS.Platform): SystemProbe => {
      const probe = fakeProbe({
        platform,
        tools: { swiftc: swift },
        env: { MY_CREATIVE_STUDIO_HOME: tempDir() },
      });
      return {
        ...probe,
        run: (command, args) => {
          started.push(`${platform} ${command}`);
          return probe.run(command, args);
        },
      };
    };
    const swiftcOn = (platform: NodeJS.Platform) =>
      runDoctor({ probe: watched(platform), projectDir: tempDir(), tools: shippedTools() }).find(
        (check) => check.id === 'swiftc',
      );

    expect([swiftcOn('linux'), swiftcOn('darwin')]).toMatchObject([
      {
        status: 'warn',
        found: expect.stringContaining('Apple Vision runs on macOS only') as unknown,
        fix: null,
      },
      { status: 'ok', found: '6.1.2' },
    ]);
    expect(started.filter((line) => line.endsWith(' swiftc'))).toEqual(['darwin swiftc']);
  });

  it('prints blocks: required, optional, models (· when not downloaded), machine, studio', () => {
    const { checks } = doctor({ platform: 'linux', tools: { ffmpeg: FFMPEG, ffprobe: FFPROBE } });

    const lines = doctorLines(checks);

    expect(lines.filter((line) => !/^[✓✗!·] | {4}fix: /.test(line))).toEqual([
      'Required:',
      'Optional:',
      'Models (each downloads once, on first use):',
      'This machine:',
      'Studio:',
    ]);
    expect(lines.slice(0, 4)).toEqual([
      'Required:',
      '✓ Node.js: 22.12.0',
      '✓ ffmpeg: 7.1',
      '✓ ffprobe: 7.1',
    ]);
    expect(lines).toContain(
      '· Frame search model (CLIP ViT-B/32): downloads on first use (about 150 MB)',
    );
  });
});

describe('runDoctor: machine and studio', () => {
  it('lists the VideoToolbox encoders of a Mac with ffmpeg', () => {
    const { byId } = doctor({
      platform: 'darwin',
      tools: { ffmpeg: FFMPEG, ffprobe: FFPROBE },
      encoders: encoderListing(['h264_videotoolbox', 'hevc_videotoolbox']),
    });

    expect(byId('hardware-encoders')).toMatchObject({
      status: 'ok',
      found: 'listed by ffmpeg: h264_videotoolbox, hevc_videotoolbox',
      group: 'machine',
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
