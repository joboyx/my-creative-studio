/**
 * Which page this is: the live studio page that `mycs serve` serves, or a read-only snapshot (a
 * share link or Dailies). A snapshot's `index.html` carries `<meta name="mycs-snapshot"
 * content="internals=on|off">`; the live page has none. Fixed for the life of the page.
 *
 * @module
 */
import { framePath } from '../../../src/core/pure.js';

const meta =
  typeof document === 'undefined'
    ? null
    : document.querySelector<HTMLMetaElement>('meta[name="mycs-snapshot"]');

/**
 * True on a read-only snapshot: the page reads `run.json` and offers no answers or run controls.
 */
export const SNAPSHOT_MODE = meta !== null;

/**
 * False on a snapshot made without its internals: the page hides costs and spend, which the
 * snapshot does not hold, instead of showing $0.
 */
export const SHOW_INTERNALS = meta === null || meta.content.includes('internals=on');

// The assets whose file the snapshot on screen leaves out (its `left_out`); empty on the live page.
const leftOut = new Set<string>();

/**
 * Records the assets whose file the snapshot leaves out. The snapshot store calls it with each
 * copy of `run.json` it reads.
 */
export function setLeftOut(ids: readonly string[]): void {
  leftOut.clear();
  for (const id of ids) leftOut.add(id);
}

/**
 * False for an asset whose file the snapshot leaves out (a source): the page shows its row with
 * "Not in this snapshot" in place of a player. Always true on the live page.
 */
export function inSnapshot(id: string): boolean {
  return !leftOut.has(id);
}

/**
 * The text that stands in for the player of an asset the snapshot leaves out.
 */
export const NOT_IN_SNAPSHOT = 'Not in this snapshot';

/**
 * The address of an asset file: `/media/<path>` from the studio server, or the snapshot's own
 * copy (`media/<hash><ext>`, which the asset path already names) beside its `index.html`.
 */
export function mediaPrefix(): string {
  return SNAPSHOT_MODE ? '' : '/media/';
}

/**
 * The address of an html block frame: `/frame/<run>/<block>` from the studio server, or the
 * snapshot's frame file, with the block's time so a new version is not served from the cache.
 */
export function frameSrc(run: string, block: string, at: string): string {
  return SNAPSHOT_MODE
    ? `${framePath(run, block)}?v=${encodeURIComponent(at)}`
    : `/frame/${encodeURIComponent(run)}/${encodeURIComponent(block)}`;
}
