import type { SystemProbe } from '../../src/core/doctor/probe.js';

/**
 * The machine a fake probe describes.
 */
export interface FakeMachine {
  /**
   * The platform; defaults to `darwin`.
   */
  platform?: NodeJS.Platform;
  /**
   * The CPU architecture; defaults to `x64`.
   */
  arch?: string;
  /**
   * What `nvidia-smi -L` prints; no NVIDIA GPU when absent.
   */
  nvidia?: string;
  /**
   * The environment variables.
   */
  env?: NodeJS.ProcessEnv;
  /**
   * The Node version; defaults to `22.12.0`.
   */
  nodeVersion?: string;
  /**
   * The version line of each command (a name on PATH or a full path, such as a Blender app
   * bundle); a command not listed is not there.
   */
  tools?: Record<string, string>;
  /**
   * The files and folders that exist (model caches); no other path exists.
   */
  files?: string[];
  /**
   * What `ffmpeg -hide_banner -encoders` prints.
   */
  encoders?: string;
  /**
   * The text of `/etc/os-release`.
   */
  osRelease?: string;
  /**
   * The listed encoders whose one-frame test encode fails, with ffmpeg's last error line.
   */
  failingEncoders?: Record<string, string>;
}

/**
 * Builds a probe that answers from `machine` and runs nothing. A test encode (`-f null`) of a
 * listed encoder works unless `failingEncoders` names it.
 */
export function fakeProbe(machine: FakeMachine = {}): SystemProbe {
  const tools: Record<string, string | undefined> = machine.tools ?? {};
  return {
    platform: machine.platform ?? 'darwin',
    arch: machine.arch ?? 'x64',
    env: machine.env ?? {},
    homedir: '/home/example',
    nodeVersion: machine.nodeVersion ?? '22.12.0',
    run(command, args) {
      if (command === 'nvidia-smi') {
        return machine.nvidia === undefined
          ? { code: null, stdout: '' }
          : { code: 0, stdout: machine.nvidia };
      }
      const version = tools[command];
      if (version === undefined) return { code: null, stdout: '' };
      if (command === 'ffmpeg' && args.includes('-encoders')) {
        return { code: 0, stdout: machine.encoders ?? '' };
      }
      if (command === 'ffmpeg' && args.includes('null')) {
        const encoder = args[args.indexOf('-c:v') + 1] ?? '';
        const error = machine.failingEncoders?.[encoder];
        return error === undefined
          ? { code: 0, stdout: '' }
          : { code: 1, stdout: '', stderr: `${error}\n` };
      }
      return { code: 0, stdout: `${version}\n` };
    },
    osRelease: () => machine.osRelease ?? null,
    exists: (path) => (machine.files ?? []).includes(path),
  };
}

/**
 * A short `ffmpeg -encoders` listing with the given encoder names, in ffmpeg's layout.
 */
export function encoderListing(names: string[]): string {
  return [
    'Encoders:',
    ' V..... = Video',
    ' ------',
    ' V....D libx264              libx264 H.264 / AVC (codec h264)',
    ...names.map((name) => ` V....D ${name.padEnd(20)} ${name} encoder`),
    ' A....D aac                  AAC (Advanced Audio Coding)',
  ].join('\n');
}
