import { existsSync, rmSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { readAssets, readEvents } from './log.js';
import { playablePath } from './playable.js';

/**
 * One intermediate file of a run: its project path and size in bytes.
 */
export interface IntermediateFile {
  /**
   * The path relative to the project folder.
   */
  path: string;
  /**
   * The size in bytes.
   */
  bytes: number;
}

/**
 * The ProRes intermediate files of a run that are still on disk: every asset the run added that
 * has a preview (the tools give one only to a ProRes intermediate), and the copies of those assets
 * in `renders/<deliverable>/` that the run's versions made. The previews and the delivered files
 * are not intermediates.
 */
export function runIntermediates(projectDir: string, run: string): IntermediateFile[] {
  const events = readEvents(projectDir).filter((event) => event.run === run);
  const added = new Set(
    events.flatMap((event) =>
      event.type === 'asset.add' ? [(event.data as { asset: string }).asset] : [],
    ),
  );
  const records = new Map(
    readAssets(projectDir)
      .filter((record) => added.has(record.id) && playablePath(record) !== record.path)
      .map((record) => [record.id, record]),
  );
  const paths = [...records.values()].map((record) => record.path);
  for (const event of events) {
    if (event.type !== 'version.add') continue;
    const data = event.data as { deliverable: string; version: number; asset: string };
    const record = records.get(data.asset);
    if (record === undefined) continue;
    paths.push(`renders/${data.deliverable}/v${data.version}${extname(record.path)}`);
  }
  return paths
    .filter((path) => existsSync(join(projectDir, path)))
    .map((path) => ({ path, bytes: statSync(join(projectDir, path)).size }));
}

/**
 * Removes the ProRes intermediate files of a run (see `runIntermediates`) and returns what was
 * removed. The asset records stay; the page plays each one's preview.
 */
export function removeIntermediates(
  projectDir: string,
  run: string,
): { files: number; bytes: number } {
  const files = runIntermediates(projectDir, run);
  for (const file of files) rmSync(join(projectDir, file.path), { force: true });
  return { files: files.length, bytes: files.reduce((sum, file) => sum + file.bytes, 0) };
}
