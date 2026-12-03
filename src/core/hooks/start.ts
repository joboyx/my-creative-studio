import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { onEventAppended } from '../log.js';
import type { LoadedSettings } from '../settings/schema.js';
import { matchHooks } from './match.js';
import { HOOK_MODE, type HookJob } from './runner.js';

/**
 * What `startHooks` needs.
 */
export interface StartHooksOptions {
  /**
   * The project folder whose events start hooks. Events appended to other folders do not.
   */
  projectDir: string;
  /**
   * The studio home folder (see `studioHome`): the working folder of every hook. It is created
   * when a hook runs and it is missing.
   */
  home: string;
  /**
   * The loaded settings; only `hooks` and `hook_timeout_s` are used. Load them with
   * `loadSettings`, which takes hooks only from the home settings.
   */
  settings: Pick<LoadedSettings, 'hooks' | 'hook_timeout_s'>;
  /**
   * The script that runs a hook job when called as `node <entry> __hook <job file>`. Defaults to
   * the running script (`process.argv[1]`), which is the CLI bundle when the CLI runs.
   */
  entry?: string;
}

/**
 * Starts the event hooks of a project in this process and returns a function that stops them.
 *
 * After each event that `appendEvent` writes to the project's log, each matching hook (the exact
 * event type, then `*`) runs in the background; the append never waits for it.
 *
 * How a hook runs: the listener writes the job (command, event, timeout) to a temp file and
 * starts `process.execPath <entry> __hook <job file>` as a detached child with no stdio, then
 * unrefs it. A short CLI command can therefore exit at once: the hook runner lives on, is not
 * cut off, and is not waited for. The runner deletes the job file, runs the command through the
 * platform shell (`/bin/sh -c` on macOS and Linux, `cmd.exe /d /s /c` on Windows) in the studio
 * home folder with the event JSON on stdin, and kills the command's process tree at the timeout
 * (a process group kill on POSIX, `taskkill /T` on Windows). On a non-zero exit, a timeout or a
 * start failure the runner appends one `warn` event. The job goes through a file, not argv or
 * stdin, because an event can be longer than a Windows command line, and a pipe to a detached
 * child would need the parent to stay alive until it is drained. When the runner itself cannot
 * start (for example no free process slot), the job file is removed and the failure becomes a
 * process warning: the host process keeps running.
 */
export function startHooks(options: StartHooksOptions): () => void {
  const projectDir = resolve(options.projectDir);
  const home = resolve(options.home);
  const entry = options.entry ?? process.argv[1];
  if (entry === undefined) throw new Error('startHooks needs the CLI entry script; pass `entry`');
  return onEventAppended((dir, event) => {
    if (resolve(dir) !== projectDir) return;
    for (const { key, command } of matchHooks(options.settings.hooks, event)) {
      const job: HookJob = {
        projectDir,
        home,
        key,
        command,
        event,
        timeout_s: options.settings.hook_timeout_s,
      };
      const jobFile = join(tmpdir(), `mycs-hook-${randomUUID()}.json`);
      writeFileSync(jobFile, JSON.stringify(job), { mode: 0o600 });
      const runner = spawn(process.execPath, [resolve(entry), HOOK_MODE, jobFile], {
        // Not the caller's folder (often the project): on Windows a process's working folder
        // cannot be removed or renamed while it runs, and the runner can outlive the command.
        cwd: tmpdir(),
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      runner.on('error', (error) => {
        rmSync(jobFile, { force: true });
        process.emitWarning(`the "${key}" hook runner could not start: ${error.message}`, {
          type: 'HookRunnerError',
        });
      });
      runner.unref();
    }
  });
}
