import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readRightsRecords } from '../tools/rights-log.js';
import { readEvents } from './log.js';
import { fold } from './projection.js';
import { type WrapReport, wrapMarkdown, wrapReport } from './wrap.js';

/**
 * The folder of the wrap reports in a project: `wrap/<run>.md` for people and `wrap/<run>.json`
 * for scripts. They are derived from the logs, so the studio writes them again whenever the
 * report changes (at `mycs end`, `mycs wrap`, and a lesson in an ended run).
 */
export const WRAP_DIR = 'wrap';

/**
 * The project paths of a run's wrap files.
 */
export function wrapPaths(run: string): { md: string; json: string } {
  // A run id from the log names a file, so it keeps only letters, digits, dot, - and _.
  const name = run.replace(/[^A-Za-z0-9._-]/g, '_');
  return { md: `${WRAP_DIR}/${name}.md`, json: `${WRAP_DIR}/${name}.json` };
}

/**
 * Computes the wrap report of a run from the project's logs, with the asset records as the rights
 * log reads them.
 */
export function readWrap(projectDir: string, run: string): WrapReport {
  const events = readEvents(projectDir);
  return wrapReport({ state: fold(events, run), events, assets: readRightsRecords(projectDir) });
}

/**
 * Writes the wrap report of a run to `wrap/<run>.md` and `wrap/<run>.json` and returns their
 * project paths and the report.
 */
export function writeWrapFiles(
  projectDir: string,
  run: string,
): { md: string; json: string; report: WrapReport } {
  const report = readWrap(projectDir, run);
  const paths = wrapPaths(run);
  mkdirSync(join(projectDir, WRAP_DIR), { recursive: true });
  writeFileSync(join(projectDir, paths.md), wrapMarkdown(report));
  writeFileSync(join(projectDir, paths.json), `${JSON.stringify(report, null, 2)}\n`);
  return { ...paths, report };
}
