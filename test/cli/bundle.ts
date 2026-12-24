import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';
import { type StudioEvent, readEvents } from '../../src/core/index.js';

/**
 * The events of a project without `work.start` and `work.end`, which every tool run writes, also
 * one that fails: what a run made or changed.
 */
export function outputEvents(project: string): StudioEvent[] {
  return readEvents(project).filter(({ type }) => type !== 'work.start' && type !== 'work.end');
}

/**
 * The `mycs run start` options of a job the user gave a budget: with the Checkpoints preset, the
 * concept, storyboard and final gates ask. A run with no budget is free and asks at no gate.
 */
export const WITH_BUDGET = ['--budget', '5', '--by', 'user'] as const;

/**
 * The CLI bundle users run, built by test/global-setup.ts.
 */
export const BUNDLE = fileURLToPath(new URL('../../dist/mycs.mjs', import.meta.url));

/**
 * The same CLI with a fake tool registered, built by test/global-setup.ts for the tests only.
 * The fake tool is never in the bundle users run.
 */
export const FAKE_TOOL_BUNDLE = fileURLToPath(new URL('../../dist/test/mycs.mjs', import.meta.url));

/**
 * What a run of the CLI gave: the exit code, stdout without the last newline, and stderr.
 */
export interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

/**
 * Runs a built CLI bundle as an agent would: in the project folder, with a temp studio home.
 */
export interface CliRunner {
  /**
   * Runs the CLI in the folder `cwd`.
   */
  at(cwd: string, ...args: string[]): CliResult;
  /**
   * Runs the CLI in the project folder.
   */
  text(...args: string[]): CliResult;
  /**
   * Runs the CLI and parses its stdout, one JSON object or nothing.
   */
  json(...args: string[]): CliResult & { json: Record<string, unknown> | undefined };
  /**
   * Runs the CLI and expects exit code 0; returns the parsed stdout object.
   */
  ok(...args: string[]): Record<string, unknown>;
  /**
   * Starts the CLI without waiting, for a command that blocks (wait).
   */
  start(...args: string[]): Promise<{
    status: number | null;
    json: Record<string, unknown> | undefined;
    stderr: string;
  }>;
}

/**
 * Makes a runner for a CLI bundle. `project`, `home` and `env` are read at each call, so a test
 * can make new temp folders in `beforeEach`. `env` adds to or replaces variables of the test
 * process environment.
 */
export function cliRunner(options: {
  project: () => string;
  home: () => string;
  bundle?: string;
  env?: () => NodeJS.ProcessEnv;
}): CliRunner {
  const bundle = options.bundle ?? BUNDLE;
  const env = (): NodeJS.ProcessEnv => ({
    ...process.env,
    ...options.env?.(),
    MY_CREATIVE_STUDIO_HOME: options.home(),
  });

  const at = (cwd: string, ...args: string[]): CliResult => {
    const result = spawnSync(process.execPath, [bundle, ...args], {
      cwd,
      encoding: 'utf8',
      env: env(),
    });
    return { status: result.status, stdout: result.stdout.trim(), stderr: result.stderr };
  };
  const text = (...args: string[]) => at(options.project(), ...args);
  const json = (...args: string[]) => {
    const result = text(...args);
    return {
      ...result,
      json:
        result.stdout === '' ? undefined : (JSON.parse(result.stdout) as Record<string, unknown>),
    };
  };
  const ok = (...args: string[]): Record<string, unknown> => {
    const result = json(...args);
    expect(result, `mycs ${args.join(' ')}`).toMatchObject({ status: 0, stderr: '' });
    return result.json ?? {};
  };
  const start: CliRunner['start'] = (...args) => {
    const child = spawn(process.execPath, [bundle, ...args], {
      cwd: options.project(),
      env: env(),
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => (stdout += chunk));
    child.stderr.on('data', (chunk: string) => (stderr += chunk));
    return new Promise((resolve) => {
      child.on('close', (status) =>
        resolve({
          status,
          json: stdout.trim() === '' ? undefined : (JSON.parse(stdout) as Record<string, unknown>),
          stderr,
        }),
      );
    });
  };
  return { at, text, json, ok, start };
}

/**
 * Passes the final gate as a user does: the agent opens it and relays the user's `approve`.
 * Delivery and the end of a run need it while the final gate asks (Steer and Checkpoints). The
 * pass covers only the versions, takes and picks of the run, so `ship` names the other assets a
 * test delivers (a plain source): they are picked first.
 */
export function approveFinal(cli: Pick<CliRunner, 'ok'>, ...ship: string[]): void {
  for (const asset of ship) cli.ok('asset', 'status', asset, 'pick');
  cli.ok('gate', 'open', 'final', '--title', 'Deliver these files?');
  cli.ok('gate', 'resolve', 'final', 'approve', '--by', 'user');
}
