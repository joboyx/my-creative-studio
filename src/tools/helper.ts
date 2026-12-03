import { ToolFailure } from '../core/tools/contract.js';
import { spawnTool } from './children.js';

/**
 * How a helper process (uv with a Python script, Blender) reports that it cannot run: the
 * failure for a command that is not installed, and the failure for an exit code other than 0,
 * built from the last line it wrote to stderr (and the last 4000 characters, for a traceback).
 */
export interface HelperFailures {
  /**
   * The failure when the command is not on PATH (or not at the given path).
   */
  missing: () => ToolFailure;
  /**
   * The failure for an exit code other than 0.
   */
  failed: (code: number | null, last: string, tail: string) => ToolFailure;
}

/**
 * Runs a helper process with no shell (see `spawnTool`: it stops with mycs) and waits for it.
 * Its stdout and stderr go to the CLI's stderr, so stdout keeps only the contract line, and the
 * user sees the progress of a long helper (a model download, a Blender render).
 */
export function runHelper(
  command: string,
  args: readonly string[],
  failures: HelperFailures,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const child = spawnTool(command, args);
    child.stdout.pipe(process.stderr, { end: false });
    let tail = '';
    child.stderr.on('data', (chunk: Buffer) => {
      process.stderr.write(chunk);
      tail = (tail + chunk.toString('utf8')).slice(-4000);
    });
    child.on('error', (error: NodeJS.ErrnoException) => {
      reject(error.code === 'ENOENT' ? failures.missing() : error);
    });
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(failures.failed(code, tail.trim().split('\n').at(-1) ?? '', tail));
    });
  });
}

/**
 * A Python environment that uv makes on demand: the Python version and the pinned packages. uv
 * caches them, so only the first run downloads them.
 */
export interface UvPython {
  /**
   * The Python version, such as `3.12`.
   */
  python: string;
  /**
   * The pinned packages, such as `numpy==2.3.5`.
   */
  packages: readonly string[];
}

/**
 * The arguments of `uv run` for a shipped Python script: `run --no-project --python <v> --with
 * <pkg>… python <script> <args>`. `--no-project` keeps uv from reading a pyproject.toml in the
 * user's project folder.
 */
export function uvArgs(env: UvPython, script: string, args: readonly string[]): string[] {
  return [
    'run',
    '--no-project',
    '--python',
    env.python,
    ...env.packages.flatMap((pkg) => ['--with', pkg]),
    'python',
    script,
    ...args,
  ];
}

/**
 * The failure for a missing uv, naming the tool that needs it.
 */
export function uvMissing(what: string): ToolFailure {
  return new ToolFailure(
    `uv is not installed: ${what}`,
    'install uv (https://docs.astral.sh/uv/getting-started/installation/); mycs doctor prints the install command for this machine',
  );
}
