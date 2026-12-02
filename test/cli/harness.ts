import { Command } from 'commander';
import { vi } from 'vitest';
import { addGlobalOptions } from '../../src/cli/context.js';

/**
 * Runs one CLI command in this process: builds a program with the global `--project` and `--run`
 * options, lets `register` add the command, parses `args` and returns what the command wrote to
 * stdout and stderr and the exit code it set.
 */
export async function runCommand(
  register: (program: Command) => void,
  args: string[],
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const program = addGlobalOptions(new Command('mycs')).exitOverride();
  register(program);
  const out: string[] = [];
  const err: string[] = [];
  const writeOut = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    out.push(String(chunk));
    return true;
  });
  const writeErr = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    err.push(String(chunk));
    return true;
  });
  process.exitCode = undefined;
  try {
    await program.parseAsync(args, { from: 'user' });
  } finally {
    writeOut.mockRestore();
    writeErr.mockRestore();
  }
  const exitCode = Number(process.exitCode ?? 0);
  process.exitCode = undefined;
  return { stdout: out.join(''), stderr: err.join(''), exitCode };
}
