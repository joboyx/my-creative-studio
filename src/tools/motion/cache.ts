import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { DoctorCheck } from '../../core/doctor/checks.js';
import { studioHome } from '../../core/settings/home.js';
import { ToolFailure } from '../../core/tools/contract.js';

/**
 * The Remotion version the studio installs and drives. Every `@remotion/*` package must have
 * exactly this version, since Remotion checks that they match.
 */
export const REMOTION_VERSION = '4.0.548';

/**
 * The packages of the motion cache, with the versions `mycs motion install` installs. The studio
 * never ships Remotion: it installs it on demand, once per machine, into the cache folder.
 */
export const MOTION_PACKAGES: Readonly<Record<string, string>> = {
  remotion: REMOTION_VERSION,
  '@remotion/player': REMOTION_VERSION,
  '@remotion/bundler': REMOTION_VERSION,
  '@remotion/renderer': REMOTION_VERSION,
  react: '19.3.1',
  'react-dom': '19.3.1',
  esbuild: '0.28.2',
};

/**
 * What one motion step needs from the cache: `preview` builds the live preview for the studio
 * page (esbuild and the Remotion Player); `render` renders a composition to a video file.
 */
export type MotionNeed = 'preview' | 'render';

const NEEDS: Record<MotionNeed, readonly string[]> = {
  preview: ['remotion', '@remotion/player', 'react', 'react-dom', 'esbuild'],
  render: ['remotion', '@remotion/bundler', '@remotion/renderer', 'react', 'react-dom'],
};

/**
 * The environment variable that names another motion cache folder, such as one shared by
 * several studio homes.
 */
export const MOTION_DIR_ENV = 'MYCS_REMOTION_DIR';

/**
 * Remotion's licence terms, as the studio states them before it installs Remotion and in
 * `mycs doctor`.
 */
export const REMOTION_LICENCE =
  'Remotion is free for individuals and for companies of up to 3 people; a larger company needs a company licence (https://www.remotion.dev/license). The studio does not ship it: it installs on this machine only.';

/**
 * The motion cache folder: `$MYCS_REMOTION_DIR` when set, else `cache/remotion/` in the studio
 * home. One folder serves every project and run on the machine, so no run installs Remotion.
 */
export function motionDir(env: NodeJS.ProcessEnv = process.env): string {
  return env[MOTION_DIR_ENV] || join(studioHome({ env }), 'cache', 'remotion');
}

/**
 * What the motion cache holds: the Remotion version, and the packages a step needs that are
 * missing or have another version than `MOTION_PACKAGES` (a `@remotion/*` package must match
 * exactly; the others only need to be there).
 */
export interface MotionStatus {
  /**
   * The cache folder.
   */
  dir: string;
  /**
   * The installed `remotion` version, or null when it is not installed.
   */
  version: string | null;
  /**
   * The packages each step still needs, as `name` or `name@installed (needs <version>)`.
   */
  missing: Record<MotionNeed, string[]>;
}

function installedVersion(dir: string, name: string): string | null {
  const file = join(dir, 'node_modules', ...name.split('/'), 'package.json');
  if (!existsSync(file)) return null;
  return (JSON.parse(readFileSync(file, 'utf8')) as { version?: string }).version ?? null;
}

/**
 * Reads what the motion cache in `dir` holds. It reads package files only.
 */
export function motionStatus(dir: string): MotionStatus {
  const problem = (name: string): string | null => {
    const found = installedVersion(dir, name);
    if (found === null) return name;
    const wanted = MOTION_PACKAGES[name] ?? found;
    const exact = name === 'remotion' || name.startsWith('@remotion/');
    return exact && found !== wanted ? `${name}@${found} (needs ${wanted})` : null;
  };
  const missing = (need: MotionNeed) =>
    NEEDS[need].map(problem).filter((entry): entry is string => entry !== null);
  return {
    dir,
    version: installedVersion(dir, 'remotion'),
    missing: { preview: missing('preview'), render: missing('render') },
  };
}

/**
 * The doctor line of the motion cache: `ok` with the version and the licence when a render can
 * run; `warn` with what is missing otherwise. It names `mycs motion install` but gives no fix
 * line, so `mycs setup` does not ask every user for a 250 MB install that only motion work needs.
 */
export function motionDoctorCheck(env: NodeJS.ProcessEnv): DoctorCheck {
  const status = motionStatus(motionDir(env));
  const base = {
    id: 'remotion',
    label: 'Remotion (motion)',
    need: 'optional: only motion work (motion.preview, motion.render) needs it',
    fix: null,
  };
  if (status.missing.render.length === 0 && status.missing.preview.length === 0) {
    return {
      ...base,
      status: 'ok',
      found: `${status.version} in ${status.dir}. ${REMOTION_LICENCE}`,
    };
  }
  const missing = [...new Set([...status.missing.preview, ...status.missing.render])];
  return {
    ...base,
    status: 'warn',
    found: `not installed in ${status.dir} (missing ${missing.join(', ')}); mycs motion install adds it on demand. ${REMOTION_LICENCE}`,
  };
}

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
