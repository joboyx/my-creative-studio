import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { z } from 'zod';
import { replaceFile } from './fs-retry.js';
import { type LibraryRun, libraryRuns } from './library-view.js';
import { readAssets, readEvents } from './log.js';
import { STUDIO_DIR } from './project-folder.js';

/**
 * The project folders the studio home knows, for the library: `<home>/projects.json`. `mycs init`
 * and `mycs run start` add the project they work in, and `mycs library add <dir>` adds one made
 * before. The library reads each project's own logs; the list holds only the folders.
 *
 * @module
 */

/**
 * The file of the known project folders, relative to the studio home.
 */
export const PROJECTS_FILE = 'projects.json';

const projectsFile = z.object({
  projects: z.array(z.object({ dir: z.string().min(1), added_at: z.iso.datetime() })),
});

/**
 * One known project folder.
 */
export type KnownProject = z.infer<typeof projectsFile>['projects'][number];

/**
 * Returns the project folders the studio home knows, oldest first. A missing file is an empty
 * list; a file that does not parse throws, naming the file.
 */
export function knownProjects(home: string): KnownProject[] {
  const file = join(home, PROJECTS_FILE);
  if (!existsSync(file)) return [];
  const parsed = projectsFile.safeParse(JSON.parse(readFileSync(file, 'utf8')));
  if (!parsed.success) {
    throw new Error(`${file} is not a list of project folders: ${z.prettifyError(parsed.error)}`);
  }
  return parsed.data.projects;
}

/**
 * Adds a project folder to the studio home's list, unless it is there already. Returns true when
 * it was added. The file is written whole through a temp file, so a reader never sees half of it.
 */
export function rememberProject(home: string, dir: string): boolean {
  const absolute = resolve(dir);
  const projects = knownProjects(home);
  if (projects.some((entry) => entry.dir === absolute)) return false;
  mkdirSync(home, { recursive: true });
  const file = join(home, PROJECTS_FILE);
  const temp = `${file}.${process.pid}.tmp`;
  const next = [...projects, { dir: absolute, added_at: new Date().toISOString() }];
  writeFileSync(temp, `${JSON.stringify({ projects: next }, null, 2)}\n`);
  // The studio page server can be reading the list.
  replaceFile(temp, file);
  return true;
}

/**
 * The key that names a project in page addresses: 12 hex digits of the hash of its folder path,
 * so an address never shows a local path.
 */
export function projectKey(dir: string): string {
  return createHash('sha256').update(resolve(dir)).digest('hex').slice(0, 12);
}

/**
 * True when a folder is a studio project (it has a `.my-creative-studio/` folder).
 */
export function isProject(dir: string): boolean {
  return existsSync(join(dir, STUDIO_DIR));
}

/**
 * The library: the runs of every known project and of `also` (the project a page serves), and
 * the known folders that are no longer studio projects (moved or deleted).
 */
export function readLibrary(
  home: string,
  also: readonly string[] = [],
): { runs: LibraryRun[]; projects: { key: string; dir: string }[]; missing: string[] } {
  const dirs = [
    ...new Set([...knownProjects(home).map((entry) => entry.dir), ...also.map((d) => resolve(d))]),
  ];
  const present = dirs.filter(isProject);
  const runs = present.flatMap((dir) =>
    libraryRuns(readEvents(dir), readAssets(dir), { key: projectKey(dir), name: basename(dir) }),
  );
  return {
    runs,
    projects: present.map((dir) => ({ key: projectKey(dir), dir })),
    missing: dirs.filter((dir) => !isProject(dir)),
  };
}

/**
 * The folder of a known project (or of `also`) by its key, or undefined.
 */
export function projectByKey(
  home: string,
  key: string,
  also: readonly string[] = [],
): string | undefined {
  const dirs = [...knownProjects(home).map((entry) => entry.dir), ...also.map((d) => resolve(d))];
  return dirs.find((dir) => projectKey(dir) === key && isProject(dir));
}
