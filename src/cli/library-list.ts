import { isProject, readLibrary } from '../core/library.js';
import { type LibraryFilter, filterLibrary } from '../core/library-view.js';
import { printJson } from './json-output.js';

/*
 * The output of `mycs library list`, shared by the command (`commands/library.ts`) and its fast
 * path (`read-fast.ts`), so both print the same.
 */

/**
 * Prints the runs of every project the studio home `home` knows, and of the project `here` when
 * it is one, as `mycs library list` does: the runs that pass `filter`, newest first, as one JSON
 * line with `json`, else one line per run and one per known folder that is no project any more.
 */
export function printLibraryList(
  home: string,
  here: string,
  filter: LibraryFilter,
  json: boolean,
): void {
  const { runs, projects, missing } = readLibrary(home, isProject(here) ? [here] : []);
  const shown = filterLibrary(runs, filter);
  if (json) {
    printJson({ runs: shown, projects, missing });
    return;
  }
  const lines = shown.map(
    (entry) =>
      `${entry.project.name}/${entry.run}  ${entry.state}  ${entry.started_at.slice(0, 10)}  ${entry.workflow ?? '-'}  ${entry.title ?? ''}  ${entry.delivered} delivered${entry.ai_made ? '  AI-made' : ''}`,
  );
  const gone = missing.map((dir) => `! not a studio project any more: ${dir}`);
  process.stdout.write(`${[...(lines.length === 0 ? ['No runs.'] : lines), ...gone].join('\n')}\n`);
}
