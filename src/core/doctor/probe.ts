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
  /**
   * Whether a file or folder exists, for the model and package caches.
   */
  exists(path: string): boolean;
}

const OS_RELEASE = '/etc/os-release';

/*
 * The probe that `systemProbe` returns instead of the running machine, set only by the test
 * bundle (`useProbe`), so a CLI test can describe the machine it needs.
 */
let replacement: (() => SystemProbe) | undefined;

/**
 * Makes `systemProbe` return the probe of `factory`. Only the test bundle calls it: the CLI that
 * users run always reads the running machine.
 */
export function useProbe(factory: () => SystemProbe): void {
  replacement = factory;
}

/**
 * Returns the probe of the running machine.
 */
export function systemProbe(): SystemProbe {
  if (replacement !== undefined) return replacement();
  return {
    platform: process.platform,
    arch: process.arch,
    env: process.env,
    homedir: homedir(),
    nodeVersion: process.versions.node,
    run(command, args) {
      /*
       * A tool that hangs must not hang the doctor. A `.cmd` script (npm on Windows) starts only
       * through a shell; the arguments are the fixed version flags of a requirement.
       */
      const shell = process.platform === 'win32' && command.endsWith('.cmd');
      const result = spawnSync(command, args, { encoding: 'utf8', timeout: 15_000, shell });
      return { code: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
    },
    osRelease() {
      return existsSync(OS_RELEASE) ? readFileSync(OS_RELEASE, 'utf8') : null;
    },
    exists: (path) => existsSync(path),
  };
}
