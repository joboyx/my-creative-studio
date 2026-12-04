import { type Command, Option } from 'commander';
import { type CraftNote, findNote } from '../../core/craft.js';
import { CRAFT_KINDS, type CraftKind } from '../../core/schema/craft.js';
import { studioHome } from '../../core/settings/home.js';
import { projectDirOf } from '../context.js';
import { craftLibrary, craftSummary, printCraftList, staleness } from '../craft-list.js';
import { example } from '../help.js';
import { CliError, printJson } from '../output.js';

const KINDS = Object.keys(CRAFT_KINDS) as CraftKind[];

function library(command: Command): { notes: CraftNote[]; home: string } {
  const home = studioHome();
  return { notes: craftLibrary(projectDirOf(command), home), home };
}

/**
 * Registers `mycs craft list` and `mycs craft show <note>`: the craft library, merged from the
 * shipped notes, the studio home (`<home>/craft/`) and the project (`.my-creative-studio/craft/`).
 */
export function register(program: Command): void {
  const craft = program
    .command('craft')
    .description(
      'Read the craft notes: engines, techniques, principles and stage guides, with your own and the project lessons merged in',
    );

  const list = craft
    .command('list')
    .description('List the craft notes with their kind, title and verified date')
    .addOption(new Option('--kind <kind>', 'only notes of one kind').choices(KINDS))
    .option('--json', 'print the notes as JSON for agents and scripts')
    .action((options: { kind?: CraftKind; json?: boolean }, self: Command) => {
      const { notes, home } = library(self);
      printCraftList(notes, home, options);
    });
  example(list, 'mycs craft list --kind engine');

  const show = craft
    .command('show')
    .description(
      'Print one craft note: the shipped text, then what your studio home and the project add',
    )
    .argument('<note>', 'the note id (engines/seedance), its file name (seedance) or a stage (W5)')
    .option('--json', 'print the note as JSON for agents and scripts')
    .action((name: string, options: { json?: boolean }, self: Command) => {
      const { notes, home } = library(self);
      const found = findNote(notes, name);
      if (!('note' in found)) {
        throw new CliError(
          found.candidates.length === 0
            ? `no craft note "${name}"`
            : `"${name}" names ${found.candidates.length} notes`,
          found.candidates.length === 0
            ? 'run mycs craft list for the note ids'
            : `use one id: ${found.candidates.join(', ')}`,
        );
      }
      const { note } = found;
      const stale = staleness(notes, home).get(note.id);
      if (options.json) {
        printJson({
          ...craftSummary(note, stale),
          sources: note.sources,
          parts: note.parts,
          text: note.text,
        });
        return;
      }
      const head = [
        `${note.id} · ${note.kind} · verified ${note.verified ?? 'never'} · ${note.parts.map((part) => part.layer).join(' + ')}`,
        ...(stale === undefined
          ? []
          : [`! stale: ${stale.reasons.join('; ')}. Check the facts below against the sources.`]),
      ];
      const sources = note.sources.length === 0 ? [] : ['', `Sources: ${note.sources.join('; ')}`];
      process.stdout.write(`${[...head, '', note.text, ...sources].join('\n')}\n`);
    });
  example(show, 'mycs craft show engines/seedance', 'mycs craft show W5');
}
