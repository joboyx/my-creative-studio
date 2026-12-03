import { copyFileSync, cpSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Command } from 'commander';
import { findInstalledFile } from '../../core/installed-file.js';
import { DELIVERABLE_NAME } from '../../core/versions.js';
import {
  REMOTION_LICENCE,
  REMOTION_VERSION,
  installMotion,
  motionDir,
  motionStatus,
} from '../../tools/motion/cache.js';
import { existingProjectDir } from '../context.js';
import { example } from '../help.js';
import { CliError, printJson } from '../output.js';

/**
 * The files `mycs motion init` writes from the shipped scaffold (`data/motion/scaffold/`) and
 * the bundled font, relative to the new motion project folder.
 */
const FONT_FILES = ['IBMPlexSans-Bold.ttf', 'OFL.txt'];

/**
 * Writes a motion project from the shipped scaffold into `work/motion/<name>/`: a Remotion
 * project with one 9:16 title card composition, its props file and the bundled font. Never
 * writes over a folder that exists. Returns the folder relative to the project.
 */
export function scaffoldMotion(projectDir: string, name: string): string {
  const path = `work/motion/${name}`;
  const dir = join(projectDir, 'work', 'motion', name);
  if (existsSync(dir)) {
    throw new CliError(
      `${path} exists`,
      `edit the code there, or pick another name for a new motion project`,
    );
  }
  mkdirSync(join(dir, 'fonts'), { recursive: true });
  cpSync(findInstalledFile(import.meta.url, join('data', 'motion', 'scaffold')), dir, {
    recursive: true,
  });
  const fonts = findInstalledFile(import.meta.url, join('data', 'fonts', 'ibm-plex-sans'));
  for (const file of FONT_FILES) copyFileSync(join(fonts, file), join(dir, 'fonts', file));
  return path;
}

/**
 * Registers `mycs motion init <name>` (a motion project to write Remotion code in) and
 * `mycs motion install` (Remotion into the shared motion cache, on demand).
 */
export function register(program: Command): void {
  const group = program
    .command('motion')
    .description('Start a motion project (Remotion code) and install Remotion on demand');
  example(group, 'mycs motion init title-card', 'mycs motion install');

  const init = group
    .command('init')
    .description(
      'Write a Remotion project to work/motion/<name>/: a 9:16 title card composition, props.json and the bundled font; prints its path',
    )
    .argument('<name>', 'the motion project name: lowercase letters, digits and -')
    .action((name: string, _options: unknown, self: Command) => {
      if (!DELIVERABLE_NAME.test(name)) {
        throw new CliError(
          `"${name}" is not a motion project name`,
          'use lowercase letters, digits and -, such as title-card',
        );
      }
      const code = scaffoldMotion(existingProjectDir(self), name);
      const status = motionStatus(motionDir());
      printJson({
        code,
        compositions: `${code}/src/compositions.tsx`,
        props: `${code}/props.json`,
        remotion: status.missing.preview.length === 0 ? status.version : null,
      });
    });
  example(init, 'mycs motion init title-card');

  const install = group
    .command('install')
    .description(
      `Install Remotion ${REMOTION_VERSION} into the shared motion cache (about 250 MB, once per machine; $MYCS_REMOTION_DIR sets another folder). Ask the user first: ${REMOTION_LICENCE}`,
    )
    .action(async () => {
      const dir = motionDir();
      process.stderr.write(
        `Installing Remotion ${REMOTION_VERSION} into ${dir}.\n${REMOTION_LICENCE}\n`,
      );
      const status = await installMotion(dir);
      printJson({ dir, version: status.version, missing: status.missing });
    });
  example(install, 'mycs motion install');
}
