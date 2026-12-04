// Prints the --help text of every mycs command as one JSON object, keyed by the command path
// (`""` for mycs itself, `gate open`, `run video.cut`), for the docs test (test/skill-docs.test.ts).
// It builds the program the CLI runs (src/cli/program.ts) in one process, so the test does not
// start the CLI once per command: each start takes most of a second on Windows.
import type { Command } from 'commander';
import { buildProgram } from '../../../src/cli/program.js';

const help: Record<string, string> = {};

function walk(command: Command, path: readonly string[]): void {
  help[path.join(' ')] = command.helpInformation();
  for (const sub of command.commands) walk(sub, [...path, sub.name()]);
}

walk(buildProgram(), []);
process.stdout.write(`${JSON.stringify(help)}\n`);
