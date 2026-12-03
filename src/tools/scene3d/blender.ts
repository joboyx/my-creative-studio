import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import {
  BLENDER_INSTALL,
  type FoundBlender,
  MIN_BLENDER,
  blenderCommand,
  blenderGpu,
  locateBlender,
} from '../../core/doctor/blender.js';
import { installTarget } from '../../core/doctor/checks.js';
import { systemProbe } from '../../core/doctor/probe.js';
import { findInstalledFile } from '../../core/installed-file.js';
import { ToolFailure } from '../../core/tools/contract.js';
import { runHelper } from '../helper.js';

/**
 * Finds a supported Blender on this machine (`MYCS_BLENDER`, PATH, the usual install folders),
 * or throws a ToolFailure with the install command for this machine. The studio never installs
 * Blender itself.
 */
export function requireBlender(): FoundBlender {
  const probe = systemProbe();
  const found = locateBlender(probe.run, probe.platform, probe.env, probe.homedir);
  const fix = BLENDER_INSTALL[installTarget(probe.platform, probe.osRelease())];
  if (found === undefined) {
    throw new ToolFailure(
      'the 3D tools need Blender, and it is not on this machine',
      `ask the user to install it: ${fix}; then run mycs doctor`,
    );
  }
  if (!found.supported) {
    throw new ToolFailure(
      `Blender ${found.version} is too old; the 3D tools need ${MIN_BLENDER.major}.${MIN_BLENDER.minor} or later`,
      `ask the user to update it: ${fix}`,
    );
  }
  return found;
}

/**
 * Runs one of the shipped Blender scripts (`python/blender/<name>.py`) headless, with factory
 * settings (no user add-ons or preferences), and exits 1 on a Python error in it. `args` go to
 * the script after `--`. `what` names the step in the failure message.
 */
export function runBlender(
  blender: FoundBlender,
  name: 'build' | 'render',
  args: readonly string[],
  what: string,
  hint: string,
): Promise<void> {
  const script = findInstalledFile(import.meta.url, join('python', 'blender', `${name}.py`));
  const line = blenderCommand(blender.path, [
    ...['--background', ...blenderGpu(process.platform).args, '--factory-startup'],
    ...['--python-exit-code', '1'],
    ...['--python', script, '--', ...args],
  ]);
  return runHelper(line.command, line.args, {
    missing: () => new ToolFailure(`Blender at ${blender.path} did not start`, 'run mycs doctor'),
    failed: (code, last) =>
      new ToolFailure(`${what} failed (Blender exit ${String(code)}): ${last}`, hint),
  });
}

/**
 * Resolves a path input that must name a file inside the project's `work/` folder: its absolute
 * path and its path relative to the project (with `/`), or a ToolFailure that names the fix.
 */
export function workFile(
  projectDir: string,
  value: string,
  flag: string,
  hint: string,
): { file: string; path: string } {
  const file = resolve(projectDir, value);
  const work = join(projectDir, 'work');
  const inside =
    existsSync(file) && existsSync(work) && realpathSync(file).startsWith(realpathSync(work) + sep);
  if (!inside) throw new ToolFailure(`${flag} ${value} is not a file inside work/`, hint);
  return { file, path: relative(projectDir, file).split(sep).join('/') };
}

/**
 * The sha256 of a file, as `sha256:<hex>`.
 */
export function fileHash(file: string): string {
  return `sha256:${createHash('sha256').update(readFileSync(file)).digest('hex')}`;
}
