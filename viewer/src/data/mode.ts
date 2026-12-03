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
