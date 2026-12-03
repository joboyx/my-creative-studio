import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type ToolEntry, toolEntry } from '../../src/core/schema/registry.js';

const TOOLS_DIR = fileURLToPath(new URL('../../data/tools', import.meta.url));

/**
 * The shipped tool registry entries (`data/tools/*.json`), parsed with the registry schema, in
 * file name order as the build compiles them.
 */
export function shippedTools(): ToolEntry[] {
  return readdirSync(TOOLS_DIR)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => toolEntry.parse(JSON.parse(readFileSync(join(TOOLS_DIR, name), 'utf8'))));
}
