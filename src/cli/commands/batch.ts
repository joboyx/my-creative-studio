import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Command } from 'commander';
import { z } from 'zod';
import { poolLimit } from '../../core/machine-profile.js';
import { runPool } from '../../core/pool.js';
import { runContext } from '../context.js';
import { example } from '../help.js';
import { CliError, EXIT_REFUSED, parsePositive, printJson, printJsonError } from '../output.js';

/**
 * A batch file: independent jobs, each an ordered list of steps; a step is the arguments of one
 * mycs command, such as `["run", "video.cut", "--source", "as_1", "--slot", "clip-2"]`. `{N}` in
 * an argument is the `asset_id` that step N (from 1) of the same job printed.
 */
export const batchFile = z.strictObject({
  jobs: z
    .array(
      z.strictObject({
        id: z.string().min(1),
        steps: z.array(z.array(z.string()).min(1)).min(1),
      }),
    )
    .min(1),
});

/**
 * A batch file (see `batchFile`).
 */
export type BatchFile = z.infer<typeof batchFile>;

/**
 * What one step of a batch job did: its arguments (with `{N}` filled in), its exit code, and the
 * JSON it printed (stdout for exit 0 and 3, stderr for exit 1).
 */
export interface StepResult {
  args: string[];
  exit: number;
  result: unknown;
}

/**
 * What one batch job did: `done` when every step exited 0, `refused` when a studio rule refused a
 * step (exit 3), `failed` when a step failed (exit 1), `skipped` when it never started because an
 * earlier job was refused.
 */
export interface JobResult {
  id: string;
  status: 'done' | 'refused' | 'failed' | 'skipped';
  seconds: number;
  steps: StepResult[];
}

/**
 * Runs one mycs command. Tests pass a fake one.
 */
export type StepRunner = (
  args: readonly string[],
) => Promise<{ exit: number; stdout: string; stderr: string }>;

/**
 * Fills `{N}` in a step's arguments with the `asset_id` of step N of the job.
 */
export function fillRefs(args: readonly string[], done: readonly StepResult[]): string[] {
  return args.map((arg) =>
    arg.replaceAll(/\{(\d+)\}/g, (whole, n: string) => {
      const result = done[Number(n) - 1]?.result as { asset_id?: unknown } | undefined;
      if (typeof result?.asset_id !== 'string') {
        throw new CliError(
          `${whole} names no asset: step ${n} of the job has not run or made no asset`,
          'use {N} only for an earlier step of the same job that prints an asset_id',
        );
      }
      return result.asset_id;
    }),
  );
}

function parseLine(text: string): unknown {
  const line = text.trim().split('\n').at(-1) ?? '';
  try {
    return JSON.parse(line);
  } catch {
    return line;
  }
}

/**
 * Runs the jobs of a batch side by side, at most `limit` at once; each job runs its steps in
 * order and stops at the first step that does not exit 0. Once a step is refused (a gate opened,
 * the run paused or stopped), no new job starts; the running ones finish. Returns the jobs in the
 * order of the file.
 */
export async function runBatch(
  file: BatchFile,
  limit: number,
  run: StepRunner,
): Promise<JobResult[]> {
  let refused = false;
  return runPool<BatchFile['jobs'][number], JobResult>(
    file.jobs,
    limit,
    async (job) => {
      const started = performance.now();
      const steps: StepResult[] = [];
      let status: JobResult['status'] = 'done';
      for (const step of job.steps) {
        const args = fillRefs(step, steps);
        const { exit, stdout, stderr } = await run(args);
        steps.push({ args, exit, result: parseLine(exit === 1 ? stderr : stdout) });
        if (exit === 0) continue;
        status = exit === EXIT_REFUSED ? 'refused' : 'failed';
        if (exit === EXIT_REFUSED) refused = true;
        break;
      }
      const seconds = Math.round(performance.now() - started) / 1000;
      return { id: job.id, status, seconds, steps };
    },
    {
      shouldStart: () => !refused,
      skipped: (job) => ({ id: job.id, status: 'skipped', seconds: 0, steps: [] }),
    },
  );
}

/**
 * Runs `mycs <args>` as a child process of this CLI, with the project and run of the batch.
 */
function childRunner(projectDir: string, run: string): StepRunner {
  const script = process.argv[1] ?? '';
  return (args) =>
    new Promise((done, fail) => {
      const child = spawn(
        process.execPath,
        [script, '--project', projectDir, '--run', run, ...args],
        { stdio: ['ignore', 'pipe', 'pipe'] },
      );
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
      child.on('error', fail);
      child.on('close', (code) => done({ exit: code ?? 1, stdout, stderr }));
    });
}

function readBatch(path: string): BatchFile {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new CliError(
      `cannot read the batch file ${path}: ${error instanceof Error ? error.message : String(error)}`,
      'pass a JSON file: {"jobs":[{"id":"clip-2","steps":[["run","video.cut",…],…]}]}',
    );
  }
  const parsed = batchFile.safeParse(raw);
  if (!parsed.success) {
    throw new CliError(
      `the batch file does not match its shape: ${z.prettifyError(parsed.error).replaceAll('\n', ' ')}`,
      'each job is {"id": "<name>", "steps": [["run", "<tool>", "--<input>", "<value>", …], …]}',
    );
  }
  for (const job of parsed.data.jobs) {
    if (job.steps.some((step) => step[0] === 'batch')) {
      throw new CliError(
        `job ${job.id} runs mycs batch`,
        'a batch step cannot start another batch',
      );
    }
  }
  return parsed.data;
}

/**
 * Registers `mycs batch <file>`.
 */
export function register(program: Command): void {
  const command = program
    .command('batch')
    .description(
      "Run independent jobs side by side (each job: mycs commands in order, such as one clip's cut, captions and burn); at most the machine's job limit at once (measured by mycs bench, capped by the setting jobs). Every step keeps its rules: a refusal stops new jobs. Prints the jobs in file order",
    )
    .argument(
      '<file>',
      'the batch JSON: {"jobs":[{"id","steps":[[<mycs arguments>],…]}]}; {N} is the asset_id of step N of the job',
    )
    .option(
      '--jobs <n>',
      'run at most this many jobs at once (below the machine limit)',
      parsePositive,
    )
    .action(async (path: string, options: { jobs?: number }, self: Command) => {
      const context = runContext(self);
      const file = readBatch(resolve(path));
      const machine = poolLimit(context.home, context.settings.jobs);
      const limit =
        options.jobs !== undefined && Math.floor(options.jobs) < machine.jobs
          ? { jobs: Math.floor(options.jobs), from: '--jobs' }
          : machine;
      const started = performance.now();
      const jobs = await runBatch(file, limit.jobs, childRunner(context.projectDir, context.run));
      const result = {
        jobs,
        limit,
        seconds: Math.round(performance.now() - started) / 1000,
      };
      const failed = jobs.filter((job) => job.status === 'failed');
      const refusedJob = jobs.find((job) => job.status === 'refused');
      if (failed.length > 0) {
        printJson(result);
        printJsonError({
          error: `${failed.length} of ${jobs.length} jobs failed: ${failed.map((job) => job.id).join(', ')}`,
          hint: "read each failed step's result in the jobs on stdout, fix it, and run those jobs again",
        });
        process.exitCode = 1;
        return;
      }
      if (refusedJob !== undefined) {
        const last = refusedJob.steps.at(-1)?.result as
          { code?: string; message?: string } | undefined;
        printJson({
          refused: true,
          code: last?.code ?? 'refused',
          message: `job ${refusedJob.id} was refused: ${last?.message ?? 'a studio rule refused a step'}; jobs that had not started were skipped`,
          ...result,
        });
        process.exitCode = EXIT_REFUSED;
        return;
      }
      printJson(result);
    });
  example(command, 'mycs batch work/clips-2-to-5.json');
}
