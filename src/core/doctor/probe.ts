import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';

/**
 * What a command printed and how it ended.
 */
export interface RunResult {
  /**
   * The exit code, or null when the command did not start (not on PATH) or was killed.
   */
  code: number | null;
  /**
   * What the command wrote to stdout.
   */
  stdout: string;
  /**
   * What the command wrote to stderr, when known.
   */
  stderr?: string;
}

/**
 * The facts of the machine the doctor reads. Tests pass a fake one, so the checks do not depend
 * on the tools of the machine that runs the tests.
 */
export interface SystemProbe {
  /**
   * The platform, as `process.platform` names it.
   */
  platform: NodeJS.Platform;
  /**
   * The CPU architecture, as `process.arch` names it (`arm64` on Apple Silicon).
   */
  arch: string;
  /**
   * The environment variables.
   */
  env: NodeJS.ProcessEnv;
  /**
   * The user's home folder.
   */
  homedir: string;
  /**
   * The Node version without the `v`, for example `22.12.0`.
   */
  nodeVersion: string;
  /**
   * Runs a command found on PATH, with no shell, and returns its exit code and stdout.
   */
  run(command: string, args: string[]): RunResult;
  /**
   * Returns the text of `/etc/os-release`, or null when there is none (macOS, Windows).
   */
  osRelease(): string | null;
}

const OS_RELEASE = '/etc/os-release';

/**
 * Returns the probe of the running machine.
 */
export function systemProbe(): SystemProbe {
  return {
    platform: process.platform,
    arch: process.arch,
    env: process.env,
    homedir: homedir(),
    nodeVersion: process.versions.node,
    run(command, args) {
      // A tool that hangs must not hang the doctor.
      const result = spawnSync(command, args, { encoding: 'utf8', timeout: 15_000 });
      return { code: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
    },
    osRelease() {
      return existsSync(OS_RELEASE) ? readFileSync(OS_RELEASE, 'utf8') : null;
    },
  };
}
