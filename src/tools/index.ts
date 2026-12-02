import type { ToolRun } from '../core/tools/contract.js';
import { transcribeTool } from './transcribe.js';

/**
 * The implementation of each local tool, by tool id. Each tool also has a registry entry,
 * `data/tools/<id>.json`, which the build bundles into the CLI; `pairTools` fails when an entry
 * and an implementation do not match. Add one line per tool.
 */
export const TOOL_RUNS: Record<string, ToolRun> = {
  'speech.transcribe': transcribeTool,
};
