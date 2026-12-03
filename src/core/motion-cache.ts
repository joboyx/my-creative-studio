import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { studioHome } from './settings/home.js';

/*
 * Where the motion cache is and what it holds. The doctor reads it as a requirement; the motion
 * tools in src/tools/motion/cache.ts install into it and load from it.
 */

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
