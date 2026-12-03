import { join } from 'node:path';
import type { DoctorCheck, InstallTarget } from './checks.js';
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
    const result = run(path, ['--version']);
    const version = result.code === 0 ? parseBlenderVersion(result.stdout) : undefined;
    if (version !== undefined) return { path, version, supported: supportedBlender(version) };
  }
  return undefined;
}

/**
 * The doctor check of Blender, optional: the 3D tools need it, nothing else does.
 */
export function blenderCheck(
  found: FoundBlender | undefined,
  target: InstallTarget,
  platform: NodeJS.Platform,
): DoctorCheck {
  const need = `${MIN_BLENDER.major}.${MIN_BLENDER.minor} or later, for scene3d.build and scene3d.render (optional)`;
  const base = { id: 'blender', label: 'Blender', need };
  if (found === undefined) {
    return { ...base, status: 'warn', found: 'not found', fix: BLENDER_INSTALL[target] };
  }
  const where = found.path === 'blender' ? 'on PATH' : found.path;
  return found.supported
    ? {
        ...base,
        status: 'ok',
        found: `${found.version} (${where}); ${blenderGpu(platform).text}`,
        fix: null,
      }
    : {
        ...base,
        status: 'warn',
        found: `${found.version} (${where}): too old`,
        fix: BLENDER_INSTALL[target],
      };
}
