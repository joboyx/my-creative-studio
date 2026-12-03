import { join } from 'node:path';
import { findInstalledFile } from '../core/installed-file.js';
import { ToolFailure } from '../core/tools/contract.js';
import { spawnTool } from './children.js';

/**
 * The Python version and the pinned packages of one helper in `python/`. uv caches them, so only
 * the first run downloads them.
 */
export interface UvPython {
  /**
   * The Python version, such as `3.12`.
   */
  python: string;
  /**
   * The pinned packages, such as `librosa==0.11.0`.
   */
  packages: readonly string[];
}

/**
 * One helper run: which tool asks (named in errors), its script under `python/`, its Python and
 * packages, the script arguments, and the hint of a failed run.
 */
export interface UvScriptRun {
  /**
   * The tool id that runs the helper, such as `audio.beats`.
   */
  tool: string;
  /**
   * What the helper runs, for the error of a missing uv (`faster-whisper`).
   */
  runs: string;
  /**
   * The script file name under `python/`.
   */
  script: string;
  /**
   * Its Python version and pinned packages.
   */
  env: UvPython;
  /**
   * The arguments after the script.
   */
  args: readonly string[];
  /**
   * What to check when the helper exits with an error.
   */
  failureHint: string;
}

/**
 * Runs a Python helper of `python/` through uv: `uv run --no-project --python <v> --with <pkg>…
 * python <script> <args>`. `--no-project` keeps uv from reading a pyproject.toml in the user's
 * project folder. The helper's stdout and stderr (download notices, uv's install lines) go to the
 * CLI's stderr, so stdout keeps only the contract line. A missing uv is a ToolFailure with the
 * install hint; a failed helper is one with its last stderr line. uv and the Python it starts stop
 * with mycs (see `spawnTool`).
 */
export async function runUvScript(run: UvScriptRun): Promise<void> {
  const script = findInstalledFile(import.meta.url, join('python', run.script));
  const args = [
    'run',
    '--no-project',
    '--python',
    run.env.python,
    ...run.env.packages.flatMap((pkg) => ['--with', pkg]),
    'python',
    script,
    ...run.args,
  ];
  await new Promise<void>((resolve, reject) => {
    const child = spawnTool('uv', args);
    child.stdout.pipe(process.stderr, { end: false });
    let tail = '';
    child.stderr.on('data', (chunk: Buffer) => {
      process.stderr.write(chunk);
      tail = (tail + chunk.toString('utf8')).slice(-4000);
    });
    child.on('error', (error: NodeJS.ErrnoException) => {
      reject(
        error.code === 'ENOENT'
          ? new ToolFailure(
              `uv is not installed: ${run.tool} runs ${run.runs} through uv`,
              'install uv (https://docs.astral.sh/uv/getting-started/installation/); mycs doctor prints the install command for this machine',
            )
          : error,
      );
    });
    child.on('close', (code) => {
      if (code === 0) resolve();
      else {
        const last = tail.trim().split('\n').at(-1) ?? '';
        reject(
          new ToolFailure(`${run.tool} failed (exit ${String(code)}): ${last}`, run.failureHint),
        );
      }
    });
  });
}
