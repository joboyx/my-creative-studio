import { resolve } from 'node:path';
import { type Command, Option } from 'commander';
import { reuseAsset } from '../../core/actions/library.js';
import { isProject, readLibrary, rememberProject } from '../../core/library.js';
import {
  LIBRARY_STATES,
  type LibraryFilter,
  type LibraryState,
  filterLibrary,
} from '../../core/library-view.js';
import type { Author } from '../../core/schema/event.js';
import { studioHome } from '../../core/settings/home.js';
import { projectDirOf, runContext, unwrap } from '../context.js';
import { byOption, example } from '../help.js';
import { CliError, Refusal, printJson } from '../output.js';

interface ListOptions {
  search?: string;
  workflow?: string;
  state?: LibraryState;
  since?: string;
  until?: string;
  aiMade?: 'yes' | 'no';
  json?: boolean;
}

function parseDay(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value))) {
    throw new CliError(`"${value}" is not a day`, 'write a day as YYYY-MM-DD, such as 2026-12-01');
  }
  return value;
}

/**
 * Registers `mycs library list`, `mycs library add` and `mycs library reuse`: the runs of every
 * project the studio home knows, and their files for a new run.
 */
export function register(program: Command): void {
  const library = program
    .command('library')
    .description(
      'List the runs of every project your studio home knows, add a project to it, or reuse a file of an earlier run',
    );

  const list = library
    .command('list')
    .description(
      'List the runs of every known project, newest first, with their state, files and rights',
    )
    .option('--search <words>', 'words in the title, workflow, project, run or a file label')
    .option('--workflow <name>', 'only runs of this workflow')
    .addOption(new Option('--state <state>', 'only runs in this state').choices(LIBRARY_STATES))
    .option('--since <day>', 'only runs started on or after this day (YYYY-MM-DD)', parseDay)
    .option('--until <day>', 'only runs started on or before this day (YYYY-MM-DD)', parseDay)
    .addOption(
      new Option('--ai-made <yes|no>', 'only runs whose files AI made (yes) or not (no)').choices([
        'yes',
        'no',
      ]),
    )
    .option('--json', 'print the runs as JSON for agents and scripts')
    .action((options: ListOptions, self: Command) => {
      const here = projectDirOf(self);
      const { runs, projects, missing } = readLibrary(studioHome(), isProject(here) ? [here] : []);
      const filter: LibraryFilter = {
        ...(options.search === undefined ? {} : { text: options.search }),
        ...(options.workflow === undefined ? {} : { workflow: options.workflow }),
        ...(options.state === undefined ? {} : { state: options.state }),
        ...(options.since === undefined ? {} : { since: options.since }),
        ...(options.until === undefined ? {} : { until: options.until }),
        ...(options.aiMade === undefined ? {} : { ai_made: options.aiMade === 'yes' }),
      };
      const shown = filterLibrary(runs, filter);
      if (options.json) {
        printJson({ runs: shown, projects, missing });
        return;
      }
      const lines = shown.map(
        (entry) =>
          `${entry.project.name}/${entry.run}  ${entry.state}  ${entry.started_at.slice(0, 10)}  ${entry.workflow ?? '-'}  ${entry.title ?? ''}  ${entry.delivered} delivered${entry.ai_made ? '  AI-made' : ''}`,
      );
      const gone = missing.map((dir) => `! not a studio project any more: ${dir}`);
      process.stdout.write(
        `${[...(lines.length === 0 ? ['No runs.'] : lines), ...gone].join('\n')}\n`,
      );
    });
  example(list, 'mycs library list --workflow clips --state ended --json');

  const add = library
    .command('add')
    .description('Add a project folder made before to your studio home, so the library lists it')
    .argument('[dir]', 'the project folder; defaults to --project or the current folder')
    .action((dir: string | undefined, _options: unknown, self: Command) => {
      const projectDir = dir === undefined ? projectDirOf(self) : resolve(dir);
      if (!isProject(projectDir)) {
        throw new CliError(
          `${projectDir} is not a studio project (no .my-creative-studio folder)`,
          'pass the folder that mycs init made',
        );
      }
      printJson({ project: projectDir, added: rememberProject(studioHome(), projectDir) });
    });
  example(add, 'mycs library add ../launch-cut');

  const reuse = library
    .command('reuse')
    .description(
      'Bring a file of an earlier run into the current run, with its rights record (licence, source, AI-made)',
    )
    .argument('<asset_id>', 'the asset id that mycs library list --json prints')
    .option('--from <dir>', 'the project folder of the file (default: this project)')
    .addOption(byOption())
    .action((asset: string, options: { from?: string; by: Author }, self: Command) => {
      const context = runContext(self);
      const result = reuseAsset(context, {
        run: context.run,
        fromDir: options.from === undefined ? context.projectDir : resolve(options.from),
        asset,
        by: options.by,
      });
      if ('refused' in result) throw new Refusal(result.code, result.message);
      const { record } = result;
      unwrap(result.added);
      printJson({
        asset_id: record.id,
        path: record.path,
        type: record.type,
        cost_usd: record.cost_usd,
        parents: record.parents,
        rights: record.rights,
        checks: [],
      });
    });
  example(reuse, 'mycs library reuse as_01ABC --from ../launch-cut');
}
