import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  MOTION_PACKAGES,
  type MotionNeed,
  type MotionStatus,
  REMOTION_LICENCE,
  motionStatus,
} from '../../core/motion-cache.js';
import { ToolFailure } from '../../core/tools/contract.js';

// Where the cache is and what it holds lives in core, so the doctor reads it without the tools.
export {
  MOTION_DIR_ENV,
  MOTION_PACKAGES,
  type MotionNeed,
  type MotionStatus,
  REMOTION_LICENCE,
  REMOTION_VERSION,
  motionDir,
  motionStatus,
} from '../../core/motion-cache.js';

/**
 * Throws a ToolFailure that names the install command and the licence when the cache in `dir`
 * lacks a package that `need` uses.
 */
export function requireMotion(dir: string, need: MotionNeed): void {
  const { missing } = motionStatus(dir);
  if (missing[need].length === 0) return;
  throw new ToolFailure(
    `Remotion is not ready for the motion ${need} in ${dir}: missing ${missing[need].join(', ')}`,
    `ask the user, then run mycs motion install (about 250 MB, once per machine). ${REMOTION_LICENCE}`,
  );
}

/**
 * Loads a package of the motion cache. A CommonJS package comes back with its exports as named
 * properties, the same as an ES module.
 */
export async function loadMotionPackage<T>(dir: string, name: string): Promise<T> {
  const require = createRequire(join(dir, 'package.json'));
  const module = (await import(pathToFileURL(require.resolve(name)).href)) as Record<
    string,
    unknown
  >;
  const fallback = module['default'];
  return (
    typeof fallback === 'object' && fallback !== null ? { ...fallback, ...module } : module
  ) as T;
}

/**
 * The absolute folder of a package in the motion cache, for a bundler alias that keeps one copy
 * of React and Remotion in a bundle.
 */
export function motionPackageDir(dir: string, name: string): string {
  return join(dir, 'node_modules', ...name.split('/'));
}

function npm(dir: string, args: readonly string[]): Promise<void> {
  return new Promise((done, fail) => {
    // npm is a .cmd script on Windows, which only a shell starts.
    const child = spawn('npm', args, {
      cwd: dir,
      // npm's output goes to stderr: stdout holds only the command's JSON line.
      stdio: ['ignore', 2, 2],
      shell: process.platform === 'win32',
      windowsHide: true,
    });
    child.on('error', (error: NodeJS.ErrnoException) =>
      fail(
        error.code === 'ENOENT'
          ? new ToolFailure('npm is not on PATH', 'install Node 22.12 or later, which ships npm')
          : error,
      ),
    );
    child.on('close', (code) =>
      code === 0
        ? done()
        : fail(
            new ToolFailure(
              `npm install failed in ${dir} (exit ${String(code)})`,
              'read the npm output above; check the network, then run mycs motion install again',
            ),
          ),
    );
  });
}

/**
 * Installs the motion cache in `dir`: writes its `package.json` with `MOTION_PACKAGES`, runs
 * `npm install` there (its output goes to stderr, so the command's stdout stays one JSON line),
 * then has Remotion download the headless browser it renders with. Safe to run again: npm
 * changes only what differs.
 */
export async function installMotion(dir: string): Promise<MotionStatus> {
  mkdirSync(dir, { recursive: true });
  const manifest = {
    name: 'mycs-motion-cache',
    private: true,
    description: 'Remotion for my-creative-studio, installed by mycs motion install.',
    dependencies: MOTION_PACKAGES,
    // npm 11 runs no install script unless it is allowed; esbuild's checks its binary.
    allowScripts: { esbuild: true },
  };
  writeFileSync(join(dir, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  await npm(dir, ['install', '--no-audit', '--no-fund', '--loglevel', 'error']);
  const renderer = await loadMotionPackage<{
    ensureBrowser: (options?: { logLevel?: string }) => Promise<unknown>;
  }>(dir, '@remotion/renderer');
  await inMotionDir(dir, () => renderer.ensureBrowser({ logLevel: 'error' }));
  return motionStatus(dir);
}

/**
 * Runs a Remotion step with the motion cache as the working folder. Remotion keeps its headless
 * browser in `node_modules/.remotion` of the working folder's package, so in a project folder it
 * would download a second one there; in the cache it finds the one `mycs motion install` got.
 * Every path the step gets must be absolute.
 */
export async function inMotionDir<T>(dir: string, step: () => Promise<T>): Promise<T> {
  const before = process.cwd();
  process.chdir(dir);
  try {
    return await step();
  } finally {
    process.chdir(before);
  }
}
