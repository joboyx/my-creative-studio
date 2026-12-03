import { type Command, Option } from 'commander';
import {
  type CraftNote,
  type StaleNote,
  findNote,
  loadCraft,
  shippedCraftDir,
  staleEngineNotes,
} from '../../core/craft.js';
import { loadModels } from '../../core/models.js';
import { CRAFT_KINDS, type CraftKind } from '../../core/schema/craft.js';
import { studioHome } from '../../core/settings/home.js';
import { SettingsError } from '../../core/settings/load.js';
import { projectDirOf } from '../context.js';
import { example } from '../help.js';
import { CliError, printJson } from '../output.js';

const KINDS = Object.keys(CRAFT_KINDS) as CraftKind[];

function library(command: Command): { notes: CraftNote[]; home: string } {
  const home = studioHome();
  const notes = loadCraft({ shipped: shippedCraftDir(), home, projectDir: projectDirOf(command) });
  return { notes, home };
}

/*
 * The staleness of the engine notes against the model list. A model list that does not load
 * leaves the check to mycs doctor, which reports the broken file; craft reads must still work.
 */
function staleness(notes: readonly CraftNote[], home: string): Map<string, StaleNote> {
  let models: { id: string; checked: string }[];
  try {
    models = loadModels(home);
  } catch (error) {
    if (!(error instanceof SettingsError)) throw error;
    return new Map();
  }
  const { stale } = staleEngineNotes(notes, models, new Date());
  return new Map(stale.map((note) => [note.id, note]));
}

function summary(note: CraftNote, stale: StaleNote | undefined) {
  return {
    id: note.id,
    kind: note.kind,
    title: note.title,
    verified: note.verified,
    ...(note.kind === 'engine' ? { models: note.models } : {}),
    layers: note.parts.map((part) => part.layer),
    ...(stale === undefined ? {} : { stale: stale.reasons }),
  };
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
      const stale = staleness(notes, home);
      const shown = notes.filter(
        (note) => options.kind === undefined || note.kind === options.kind,
      );
      if (options.json) {
        printJson({ notes: shown.map((note) => summary(note, stale.get(note.id))) });
        return;
      }
      const lines = shown.map((note) => {
        const layers = note.parts.map((part) => part.layer).join('+');
        const mark = stale.has(note.id) ? '  (stale: mycs doctor)' : '';
        return `${note.id}  ${note.kind}  ${note.title}  verified ${note.verified ?? 'never'}  ${layers}${mark}`;
      });
      process.stdout.write(`${lines.length === 0 ? 'No craft notes.' : lines.join('\n')}\n`);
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
          ...summary(note, stale),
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
