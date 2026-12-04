import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readRunState } from '../core/fold-cache.js';
import { STUDIO_DIR } from '../core/project-folder.js';
import type { RunState } from '../core/run-state.js';
import { statusLines, summarize } from '../core/status-summary.js';
import { plainCall } from './fast-args.js';
import { printJson } from './json-output.js';

/*
 * `mycs status` is the command agents call most, between every step. The full CLI loads every
 * command, schema and tool entry before it reads one byte of the log (about 45 ms of a 70 ms
 * call), so the plain forms of `status` run from a small bundle of their own instead
 * (dist/mycs-status.mjs, which dist/mycs.mjs tries first). Anything else (help, an unknown
 * option, any error) goes to the full CLI, which gives the same answer or the error of the CLI
 * contract.
 */

/**
 * The options of a plain `mycs status` call.
 */
export interface FastStatusOptions {
  /**
   * The `--project` folder, as given.
   */
  project?: string;
  /**
   * The `--run` id.
   */
  run?: string;
  /**
   * True with `--json`.
   */
  json: boolean;
}

/**
 * Reads the arguments of a plain status call: `status` with `--json`, `--project <dir>` and
 * `--run <id>` (also as `--project=<dir>` and `--run=<id>`, the global options also before
 * `status`). Returns null for anything else, so the full CLI handles it.
 */
export function fastStatusOptions(args: readonly string[]): FastStatusOptions | null {
  const call = plainCall(args, { words: ['status'], flags: ['--json'], values: [] });
  if (call === null) return null;
  return {
    ...(call.project === undefined ? {} : { project: call.project }),
    ...(call.run === undefined ? {} : { run: call.run }),
    json: call.flags.has('--json'),
  };
}

/**
 * Prints the status of a run state as `mycs status` does: the summary as one JSON line with
 * `json`, else the human lines.
 */
export function printStatus(state: RunState, json: boolean): void {
  const summary = summarize(state);
  if (json) {
    printJson(summary);
  } else if (summary.run === null) {
    process.stdout.write('No run yet: start one with mycs run start\n');
  } else {
    process.stdout.write(`${statusLines(summary).join('\n')}\n`);
  }
}

/**
 * Answers a plain status call (see `fastStatusOptions`) and returns true, or returns false and
 * prints nothing, so the full CLI handles the call: other arguments, a folder that is not a studio
 * project, a `--run` that the log did not start, or a log the reader refuses.
 */
export function answerStatus(args: readonly string[], build: string): boolean {
  const options = fastStatusOptions(args);
  if (options === null) return false;
  const projectDir = resolve(options.project ?? process.cwd());
  if (!existsSync(join(projectDir, STUDIO_DIR))) return false;
  let state: RunState;
  try {
    ({ state } = readRunState(projectDir, build, (starts) => {
      if (options.run === undefined) return starts.at(-1);
      if (starts.includes(options.run)) return options.run;
      throw new Error(`no run ${options.run}`);
    }));
  } catch {
    // The full CLI reads the log again and reports the error as its contract says.
    return false;
  }
  printStatus(state, options.json);
  return true;
}
