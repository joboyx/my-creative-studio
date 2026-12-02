import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The studio's own folder inside a project folder: the logs, settings and review copies.
 */
export const STUDIO_DIR = '.my-creative-studio';

/**
 * The folders of a project: what the user gives (`sources`), everything made or fetched
 * (`assets`), the agent's working files (`work`), every version of each deliverable (`renders`),
 * the final files per platform (`deliver`), and the studio's own folder.
 */
export const PROJECT_DIRS = [
  'sources',
  'assets',
  'work',
  'renders',
  'deliver',
  STUDIO_DIR,
] as const;

/**
 * Creates the project folders in `dir`. Safe to run again: it creates only the folders that are
 * missing and never touches an existing file.
 */
export function initProject(dir: string): void {
  for (const name of PROJECT_DIRS) mkdirSync(join(dir, name), { recursive: true });
}
