import { existsSync, readdirSync } from 'node:fs';
import { extname, join } from 'node:path';

/**
 * The kinds of drop-in items. Each kind is a folder of the same name, in the shipped folder and
 * in the studio home folder.
 */
export const DROP_IN_KINDS = [
  'adapters',
  'models',
  'check-profiles',
  'rubric',
  'workflows',
  'sub-workflows',
  'craft',
  'library',
] as const;

/**
 * A kind of drop-in item.
 */
export type DropInKind = (typeof DROP_IN_KINDS)[number];

/**
 * One drop-in item: its id (the file name without the extension), its file, and where it came
 * from.
 */
export interface DropIn {
  /**
   * The file name without the extension.
   */
  id: string;
  /**
   * The full path of the file.
   */
  path: string;
  /**
   * `shipped` for an item that ships with the studio, `user` for one in the studio home folder.
   */
  source: 'shipped' | 'user';
}

/**
 * The two roots `loadDropIns` reads.
 */
export interface DropInRoots {
  /**
   * The folder that ships with the studio.
   */
  shippedDir: string;
  /**
   * The studio home folder (see `studioHome`).
   */
  home: string;
}

/**
 * Lists the items of one kind: the files in `<shippedDir>/<kind>/` and `<home>/<kind>/`, by id.
 * A user item with the same id as a shipped item replaces it. A missing folder has no items.
 * Hidden files (a name that starts with a dot, such as `.DS_Store`) are not items. This only
 * resolves paths; it does not read the files.
 */
export function loadDropIns(kind: DropInKind, roots: DropInRoots): Map<string, DropIn> {
  const items = new Map<string, DropIn>();
  for (const [root, source] of [
    [roots.shippedDir, 'shipped'],
    [roots.home, 'user'],
  ] as const) {
    const dir = join(root, kind);
    if (!existsSync(dir)) continue;
    const files = readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
      .map((entry) => entry.name)
      .sort();
    for (const name of files) {
      const id = name.slice(0, name.length - extname(name).length);
      items.set(id, { id, path: join(dir, name), source });
    }
  }
  return items;
}
