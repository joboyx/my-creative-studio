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
   * The environment variables.
   */
  env?: NodeJS.ProcessEnv;
  /**
   * The Node version; defaults to `22.12.0`.
   */
  nodeVersion?: string;
  /**
   * The version line of each tool on PATH; a tool not listed is not on PATH.
   */
  tools?: Partial<Record<'ffmpeg' | 'ffprobe' | 'uv', string>>;
  /**
   * What `ffmpeg -hide_banner -encoders` prints.
   */
  encoders?: string;
  /**
   * The text of `/etc/os-release`.
   */
  osRelease?: string;
}

/**
 * Builds a probe that answers from `machine` and runs nothing.
 */
export function fakeProbe(machine: FakeMachine = {}): SystemProbe {
  const tools: Record<string, string | undefined> = machine.tools ?? {};
  return {
    platform: machine.platform ?? 'darwin',
    env: machine.env ?? {},
    homedir: '/home/example',
    nodeVersion: machine.nodeVersion ?? '22.12.0',
    run(command, args) {
      const version = tools[command];
      if (version === undefined) return { code: null, stdout: '' };
      if (command === 'ffmpeg' && args.includes('-encoders')) {
        return { code: 0, stdout: machine.encoders ?? '' };
      }
      return { code: 0, stdout: `${version}\n` };
    },
    osRelease: () => machine.osRelease ?? null,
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
