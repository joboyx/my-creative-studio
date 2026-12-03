// Types for scripts/cli-bundle.mjs, so the TypeScript tests can import it.

/**
 * Reads every tool registry entry (`*.json`) in the given folders, in file name order.
 */
export function readToolEntries(dirs: readonly string[]): unknown[];

/**
 * A hash of what the CLI bundle is built from: the sources, the tool entries and the lockfile.
 */
export function buildId(toolDirs: readonly string[]): string;

/**
 * Bundles the CLI entry `entry` into `<outfile name>-cli.mjs`, with the tool registry entries of
 * `toolDirs`, and writes `outfile` as the file that starts it with Node's compile cache on.
 */
export function bundleCli(options: {
  entry: string;
  outfile: string;
  toolDirs: readonly string[];
}): Promise<void>;
