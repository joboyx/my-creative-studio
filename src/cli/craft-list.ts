import {
  type CraftNote,
  type StaleNote,
  loadCraft,
  shippedCraftDir,
  shippedCraftNotes,
  staleEngineNotes,
} from '../core/craft.js';
import { modelFacts } from '../core/models.js';
import type { CraftKind } from '../core/schema/craft.js';
import { SettingsError } from '../core/settings/load.js';
import { printJson } from './json-output.js';

/*
 * The craft library as `mycs craft list` and `mycs craft show` read it, and the output of
 * `mycs craft list`, shared by the command (`commands/craft.ts`) and its fast path
 * (`read-fast.ts`), so both print the same.
 */

/**
 * The craft notes merged from the shipped notes, the studio home and the project.
 */
export function craftLibrary(projectDir: string, home: string): CraftNote[] {
  const shipped = shippedCraftDir();
  return loadCraft({ shipped, home, projectDir }, shippedCraftNotes(shipped));
}

/**
 * The staleness of the engine notes against the model list. A model list that does not load
 * leaves the check to mycs doctor, which reports the broken file; craft reads must still work.
 */
export function staleness(notes: readonly CraftNote[], home: string): Map<string, StaleNote> {
  let models: { id: string; checked: string }[];
  try {
    models = modelFacts(home);
  } catch (error) {
    if (!(error instanceof SettingsError)) throw error;
    return new Map();
  }
  const { stale } = staleEngineNotes(notes, models, new Date());
  return new Map(stale.map((note) => [note.id, note]));
}

/**
 * One note as the JSON of `mycs craft list` and `mycs craft show` names it.
 */
export function craftSummary(note: CraftNote, stale: StaleNote | undefined) {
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
 * Prints the craft notes (of one kind, when `kind` is set) as `mycs craft list` does: one JSON
 * line with `json`, else one line per note.
 */
export function printCraftList(
  notes: readonly CraftNote[],
  home: string,
  options: { kind?: CraftKind; json?: boolean },
): void {
  const stale = staleness(notes, home);
  const shown = notes.filter((note) => options.kind === undefined || note.kind === options.kind);
  if (options.json) {
    printJson({ notes: shown.map((note) => craftSummary(note, stale.get(note.id))) });
    return;
  }
  const lines = shown.map((note) => {
    const layers = note.parts.map((part) => part.layer).join('+');
    const mark = stale.has(note.id) ? '  (stale: mycs doctor)' : '';
    return `${note.id}  ${note.kind}  ${note.title}  verified ${note.verified ?? 'never'}  ${layers}${mark}`;
  });
  process.stdout.write(`${lines.length === 0 ? 'No craft notes.' : lines.join('\n')}\n`);
}
