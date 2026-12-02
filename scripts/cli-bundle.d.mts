// Types for scripts/cli-bundle.mjs, so the TypeScript tests can import it.

/**
 * Reads every tool registry entry (`*.json`) in the given folders, in file name order.
 */
export function readToolEntries(dirs: readonly string[]): unknown[];

/**
 * Bundles the CLI entry `entry` into `outfile`, with the tool registry entries of `toolDirs`.
 */
export function bundleCli(options: {
  entry: string;
  outfile: string;
  toolDirs: readonly string[];
}): Promise<void>;
