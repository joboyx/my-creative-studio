import type { ToolRunInput } from '../core/tools/contract.js';

/**
 * Returns the file of the required `source` asset input. The CLI makes `--source` mandatory, so
 * a missing one is a bug in the registry entry.
 */
export function sourceFile(input: ToolRunInput): string {
  const source = input.assets['source'];
  if (source === undefined) throw new Error('the source input is required');
  return source.file;
}

/**
 * Returns a number input. The CLI parses `number` inputs and fills their defaults, so a value of
 * another type is a bug in the registry entry.
 */
export function numberValue(input: ToolRunInput, name: string): number {
  const value = input.values[name];
  if (typeof value !== 'number') throw new Error(`the ${name} input must be a number`);
  return value;
}
