import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { appendEvent } from '../log.js';
import type { StudioEvent } from '../schema/event.js';
import { HOOK_SOURCE_PREFIX } from './match.js';

/**
 * The hidden first CLI argument that runs one hook job: `mycs __hook <job file>`.
 */
export const HOOK_MODE = '__hook';

/**
 * One hook to run, as `startHooks` writes it to a job file for the hook runner.
 */
export interface HookJob {
  /**
   * The project folder: `MYCS_PROJECT_DIR` of the hook, and the log that gets a failure warning.
   */
  projectDir: string;
  /**
   * The studio home folder: the hook's working folder.
   */
  home: string;
  /**
   * The settings key that matched (an event type or `*`).
   */
  key: string;
  /**
   * The shell command.
   */
  command: string;
  /**
   * The event; the command gets it as JSON on stdin.
   */
  event: StudioEvent;
  /**
   * The time limit in seconds; the command is killed after it.
   */
  timeout_s: number;
}

const STDERR_LIMIT = 200;

/**
 * Runs the hook job in `jobFile` and deletes the file. The command runs through the platform
 * shell, gets the event as one JSON line (ending with a newline) on stdin, and has `MYCS_PROJECT_DIR` and `MYCS_EVENT_TYPE` set. It
 * runs in the studio home folder, never in the project folder: on Windows cmd.exe looks for a
 * command in the current folder before PATH, so a project made by someone else could plant one. A non-zero exit, a timeout or a start failure appends one `warn` event
 * (`by: studio`, `source: hook:<event type>`) to the project's log. Resolves when the command and
 * its child processes have ended.
 */
export async function runHookJob(jobFile: string): Promise<void> {
  const job = JSON.parse(readFileSync(jobFile, 'utf8')) as HookJob;
  rmSync(jobFile, { force: true });
  const problem = await runCommand(job);
  if (problem === undefined) return;
  appendEvent(job.projectDir, {
    run: job.event.run,
    by: 'studio',
    type: 'warn',
    data: {
      source: `${HOOK_SOURCE_PREFIX}${job.event.type}`,
      message: `the "${job.key}" hook ${problem}`,
    },
  });
}

/*
 * Resolves with undefined when the command exits with 0, else with what went wrong. The command
 * is not part of the message: a command line can hold a token, and the log is shared.
 */
function runCommand(job: HookJob): Promise<string | undefined> {
  mkdirSync(job.home, { recursive: true });
  return new Promise((resolve) => {
    const child = spawn(job.command, {
      shell: true,
      cwd: job.home,
      env: { ...process.env, MYCS_PROJECT_DIR: job.projectDir, MYCS_EVENT_TYPE: job.event.type },
      stdio: ['pipe', 'ignore', 'pipe'],
      // On POSIX the shell leads its own process group, so a timeout can kill the whole group.
      detached: process.platform !== 'win32',
      windowsHide: true,
    });
    let stderr = '';
    let timedOut = false;
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      if (stderr.length < STDERR_LIMIT) stderr += chunk;
    });
    // A command that does not read its stdin closes the pipe; that is its choice, not a failure.
    child.stdin.on('error', () => {});
    // One JSON line with its newline, so line-based tools (read, jq) take it as it is.
    child.stdin.end(`${JSON.stringify(job.event)}\n`);
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, job.timeout_s * 1000);
    const withStderr = (text: string) => {
      const head = stderr.slice(0, STDERR_LIMIT).trim();
      return head === '' ? text : `${text}: ${head}`;
    };
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve(`could not start: ${error.message}`);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (timedOut) resolve(withStderr(`timed out after ${job.timeout_s} s and was stopped`));
      else if (code === 0) resolve(undefined);
      else if (code === null) resolve(withStderr(`was stopped by ${signal}`));
      else resolve(withStderr(`exited with code ${code}`));
    });
  });
}

function killTree(child: ChildProcess): void {
  if (child.pid === undefined) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
  } else {
    process.kill(-child.pid, 'SIGKILL');
  }
}
