import { posix, win32 } from 'node:path';
import type { InstallTarget } from './install.js';
import type { RunResult } from './probe.js';

/**
 * The environment variable that names the Blender binary to use. When it is set, only that path
 * is tried, so a user with several Blender versions picks one.
 */
export const BLENDER_ENV = 'MYCS_BLENDER';

/**
 * The oldest Blender the 3D tools run on: the glTF exporter, Eevee and the Python API they use
 * are all in 3.6 LTS.
 */
export const MIN_BLENDER = { major: 3, minor: 6 } as const;

/**
 * How to install Blender on each kind of machine. The studio never installs it itself: it is a
 * large application the user owns.
 */
export const BLENDER_INSTALL: Record<InstallTarget, string> = {
  macos: `brew install --cask blender (or download it from https://www.blender.org/download/); a Blender.app elsewhere: set ${BLENDER_ENV} to its Contents/MacOS/Blender`,
  windows: `winget install --id BlenderFoundation.Blender -e, then put blender.exe on PATH or set ${BLENDER_ENV} to its path`,
  debian: `sudo snap install blender --classic (or download it from https://www.blender.org/download/ and set ${BLENDER_ENV} to its blender binary)`,
  linux: `Download Blender from https://www.blender.org/download/, unpack it, and put blender on PATH or set ${BLENDER_ENV} to its path`,
};

/**
 * How the 3D tools render on the GPU on a platform: the `--gpu-backend` Blender gets (Metal on
 * macOS; elsewhere none, so Blender keeps its own GPU backend, OpenGL or Vulkan) and the line the
 * doctor shows. Cycles picks its GPU in the render script (Metal, OptiX, CUDA, HIP, oneAPI, then
 * the CPU), and each render records the device it used.
 */
export function blenderGpu(platform: NodeJS.Platform): { args: string[]; text: string } {
  return platform === 'darwin'
    ? { args: ['--gpu-backend', 'metal'], text: 'renders on the GPU: Eevee on Metal' }
    : {
        args: [],
        text: "renders on the GPU: Eevee on Blender's GPU backend (OpenGL or Vulkan)",
      };
}

/**
 * A Blender binary that answered `--version`: its path (or the command name on PATH) and the
 * version it printed.
 */
export interface FoundBlender {
  /**
   * The path to start, or `blender` when it is on PATH.
   */
  path: string;
  /**
   * The version, such as `4.2.3`.
   */
  version: string;
  /**
   * True when the version is at least `MIN_BLENDER`.
   */
  supported: boolean;
}

/**
 * The places Blender is looked for, in order: only `MYCS_BLENDER` when it is set; on macOS the
 * app bundle in /Applications and ~/Applications, then `blender` on PATH; elsewhere `blender` on
 * PATH, then the usual install folders (snap and /opt on Linux, Program Files on Windows).
 */
export function blenderCandidates(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  homedir: string,
): string[] {
  const explicit = env[BLENDER_ENV];
  if (explicit !== undefined && explicit !== '') return [explicit];
  // The paths of `platform`, not of the machine this runs on (the doctor tests ask for others).
  const join = platform === 'win32' ? win32.join : posix.join;
  const app = 'Blender.app/Contents/MacOS/Blender';
  // On macOS the app bundle comes first: a `blender` on PATH there is usually a wrapper of it.
  if (platform === 'darwin') {
    return [join('/Applications', app), join(homedir, 'Applications', app), 'blender'];
  }
  const byPlatform: Partial<Record<NodeJS.Platform, string[]>> = {
    linux: ['/snap/bin/blender', '/opt/blender/blender', join(homedir, 'blender', 'blender')],
    win32: ['C:\\Program Files\\Blender Foundation\\Blender\\blender.exe'],
  };
  return ['blender', ...(byPlatform[platform] ?? [])];
}

/**
 * Reads the version from the first line Blender prints for `--version` (`Blender 4.2.3 LTS`).
 */
export function parseBlenderVersion(stdout: string): string | undefined {
  return /^Blender (\d+\.\d+(?:\.\d+)?)/m.exec(stdout)?.[1];
}

/**
 * Whether a version is at least `MIN_BLENDER`.
 */
export function supportedBlender(version: string): boolean {
  const [major = 0, minor = 0] = version.split('.').map(Number);
  return major > MIN_BLENDER.major || (major === MIN_BLENDER.major && minor >= MIN_BLENDER.minor);
}

/**
 * A command line to start: the program and its arguments.
 */
export interface CommandLine {
  /**
   * The program to start, with no shell.
   */
  command: string;
  /**
   * Its arguments.
   */
  args: string[];
}

let launch = (path: string, args: readonly string[]): CommandLine => ({
  command: path,
  args: [...args],
});

/**
 * Makes `blenderCommand` start a Blender path another way. Only the test bundle calls it, to
 * start the fake Blender (a Node script) with Node on every platform: Windows starts only real
 * programs without a shell. The CLI that users run always starts the path itself.
 */
export function useBlenderLaunch(fn: (path: string, args: readonly string[]) => CommandLine): void {
  launch = fn;
}

/**
 * The command line that starts the Blender at `path` with `args`: the path itself, with no shell.
 * Every start of Blender (the version probe, the 3D tools, the bench) goes through it.
 */
export function blenderCommand(path: string, args: readonly string[]): CommandLine {
  return launch(path, args);
}

/**
 * Finds Blender: the first candidate (`blenderCandidates`) that answers `--version` with a
 * version. `run` starts a command with no shell, as the doctor probe does.
 */
export function locateBlender(
  run: (command: string, args: string[]) => RunResult,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  homedir: string,
): FoundBlender | undefined {
  for (const path of blenderCandidates(platform, env, homedir)) {
    const probe = blenderCommand(path, ['--version']);
    const result = run(probe.command, probe.args);
    const version = result.code === 0 ? parseBlenderVersion(result.stdout) : undefined;
    if (version !== undefined) return { path, version, supported: supportedBlender(version) };
  }
  return undefined;
}
