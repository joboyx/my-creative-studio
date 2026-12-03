import { join } from 'node:path';
import { findInstalledFile } from '../core/installed-file.js';
import { ToolFailure } from '../core/tools/contract.js';
import { spawnTool } from './children.js';

/**
 * The Python version and pinned packages of one helper in `python/`. uv caches them, so only the
 * first run downloads them.
 */
export interface PythonEnv {
  /**
   * The Python version, such as `3.12`.
   */
  python: string;
  /**
   * The pinned packages, such as `faster-whisper==1.2.1`.
   */
  packages: readonly string[];
}

/**
 * Runs `python/<script>` through `uv run --no-project --python <v> --with <pkg>…` and waits for
 * it to end. `--no-project` keeps uv from reading a pyproject.toml in the user's project folder.
 * The helper's stdout and stderr (uv's install lines, a model download notice) go to the CLI's
 * stderr, so stdout keeps only the contract line. A missing uv is a ToolFailure with the install
 * hint; a failed helper one with its last stderr line. uv and the Python it starts stop with mycs
 * (see `spawnTool`). `messages.uses` ends the missing-uv error (`uv is not installed: <uses>`,
 * such as `speech.transcribe runs faster-whisper through uv`), `messages.what` names the job in
 * a failure (such as `speech to text`), and `messages.hint` is its hint.
 */
export function runUvScript(
  script: string,
  env: PythonEnv,
  args: readonly string[],
  messages: { uses: string; what: string; hint: string },
): Promise<void> {
  const { uses, what, hint } = messages;
  const path = findInstalledFile(import.meta.url, join('python', script));
  const uvArgs = [
    'run',
    '--no-project',
    '--python',
    env.python,
    ...env.packages.flatMap((pkg) => ['--with', pkg]),
    'python',
    path,
    ...args,
  ];
  return new Promise<void>((resolve, reject) => {
    const child = spawnTool('uv', uvArgs);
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
              `uv is not installed: ${uses}`,
              'install uv (https://docs.astral.sh/uv/getting-started/installation/); mycs doctor prints the install command for this machine',
            )
          : error,
      );
    });
    child.on('close', (code) => {
      if (code === 0) resolve();
      else {
        const last = tail.trim().split('\n').at(-1) ?? '';
        reject(new ToolFailure(`${what} failed (exit ${String(code)}): ${last}`, hint));
      }
    });
  });
}
