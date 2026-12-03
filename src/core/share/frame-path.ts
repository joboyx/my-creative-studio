/*
 * A name part that is the same on disk, in a URL and on every file system: other characters
 * become `_`.
 */
function safe(text: string): string {
  return text.replace(/[^A-Za-z0-9._-]/g, '_');
}

/**
 * The path of an html block frame in a snapshot, relative to its `index.html`. The snapshot
 * writer and the page both use it, so they agree.
 */
export function framePath(run: string, block: string): string {
  return `frames/${safe(run)}/${safe(block)}.html`;
}
