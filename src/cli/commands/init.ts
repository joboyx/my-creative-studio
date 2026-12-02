import { resolve } from 'node:path';
import type { Command } from 'commander';
import { initProject } from '../../core/project-folder.js';
import { projectDirOf } from '../context.js';
import { example } from '../help.js';
import { printJson } from '../output.js';

/**
 * Registers `mycs init [dir]`: creates the project folders.
 */
export function register(program: Command): void {
  const command = program
    .command('init')
    .description('Create the project folders (safe to run again)')
    .argument('[dir]', 'the project folder; defaults to --project or the current folder')
    .action((dir: string | undefined, _options: unknown, self: Command) => {
      const projectDir = dir === undefined ? projectDirOf(self) : resolve(dir);
      initProject(projectDir);
      printJson({ project: projectDir });
    });
  example(command, 'mycs init launch-cut');
}
