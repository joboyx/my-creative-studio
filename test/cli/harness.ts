import { Command } from 'commander';
import { vi } from 'vitest';
import { addGlobalOptions } from '../../src/cli/context.js';

/**
 * Runs one CLI command in this process: builds a program with the global `--project` and `--run`
 * options, lets `register` add the command, parses `args` and returns what the command wrote to
 * stdout and the exit code it set.
 */
export async function runCommand(
  register: (program: Command) => void,
  args: string[],
): Promise<{ stdout: string; exitCode: number }> {
  const program = addGlobalOptions(new Command('mycs')).exitOverride();
  register(program);
  const chunks: string[] = [];
  const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    chunks.push(String(chunk));
    return true;
  });
  process.exitCode = undefined;
  try {
    await program.parseAsync(args, { from: 'user' });
  } finally {
    write.mockRestore();
  }
  const exitCode = Number(process.exitCode ?? 0);
  process.exitCode = undefined;
  return { stdout: chunks.join(''), exitCode };
}
