import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { z } from 'zod';
import { findInstalledFile } from './installed-file.js';
import { STUDIO_DIR } from './project-folder.js';
import {
  CRAFT_KINDS,
  type CraftKind,
  type LayerCraftHeader,
  craftNoteId,
  layerCraftHeader,
  shippedCraftHeader,
} from './schema/craft.js';

/**
 * The craft library: short notes on how to make good work, in three layers that `mycs craft show`
 * merges into one text. The **shipped** notes (`craft/` of the install) change only by pull
 * request; the **studio home** (`<home>/craft/`) and the **project**
 * (`<project>/.my-creative-studio/craft/`) add to them. A note's id is its path under `craft/`
 * without `.md` (`engines/seedance`), so a file at the same path in a later layer joins that
 * note: by default its text is appended under a heading; with `merge: replace` in its header it
 * takes the place of the text and the facts before it. A file with a new path adds a note.
 *
 * @module
 */

/**
 * A layer of the library, in merge order.
 */
export type CraftLayer = 'shipped' | 'home' | 'project';

/**
 * The heading each later layer's appended text goes under.
 */
export const LAYER_HEADINGS: Record<Exclude<CraftLayer, 'shipped'>, string> = {
  home: 'From your studio home',
  project: 'From this project',
};

/**
 * A craft file that does not parse or does not fit its header schema. The message names the file;
 * the hint says how to fix it.
 */
export class CraftError extends Error {
  /**
   * The file.
   */
  readonly file: string;
  /**
   * What to do, as one line.
   */
  readonly hint: string;

  /**
   * Makes the error; the message starts with the file path.
   */
  constructor(file: string, message: string, hint: string) {
    super(`${file}: ${message}`);
    this.name = 'CraftError';
    this.file = file;
    this.hint = hint;
  }
}

/**
 * One file of one layer that a note is made of.
 */
export interface CraftPart {
  /**
   * The layer of the file.
   */
  layer: CraftLayer;
  /**
   * The full path of the file.
   */
  path: string;
  /**
   * How it joined the layers before it (`append` or `replace`); the first part has none.
   */
  merge?: 'append' | 'replace';
}

/**
 * One merged note.
 */
export interface CraftNote {
  /**
   * The path under `craft/` without `.md`, such as `engines/seedance`.
   */
  id: string;
  /**
   * N1 `engine`, N2 `technique`, N3 `principle`, N4 `stage`, N5 `taste`, N6 `gotcha`.
   */
  kind: CraftKind;
  /**
   * The title.
   */
  title: string;
  /**
   * The day the note was last checked against its sources, when one is known.
   */
  verified: string | null;
  /**
   * Where its facts come from.
   */
  sources: string[];
  /**
   * Engine notes: the model ids of the model list that the note covers.
   */
  models: string[];
  /**
   * The files the note is made of, in merge order.
   */
  parts: CraftPart[];
  /**
   * The merged Markdown text, without the headers.
   */
  text: string;
}

/**
 * The three folders the library reads. A folder that does not exist has no notes.
 */
export interface CraftRoots {
  /**
   * The shipped `craft/` folder.
   */
  shipped: string;
  /**
   * The studio home folder; its notes are in `<home>/craft/`.
   */
  home: string;
  /**
   * The project folder; its notes are in `<project>/.my-creative-studio/craft/`.
   */
  projectDir: string;
}

/**
 * Splits a note file into its header lines and its text. The header is the block between a first
 * line `---` and the next `---`; a file with no header has none.
 */
export function splitNote(text: string): { header: string[] | null; body: string } {
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return { header: null, body: text.trim() };
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
  if (end === -1) return { header: null, body: text.trim() };
  return {
    header: lines.slice(1, end),
    body: lines
      .slice(end + 1)
      .join('\n')
      .trim(),
  };
}

function unquote(value: string): string {
  return value.trim().replace(/^(['"])(.*)\1$/, '$2');
}

/**
 * Reads the header lines of a note: `key: value`, `key: [a, b]`, and `key:` followed by
 * `  - item` lines. A `[a, b]` list may start on the next line and run over several lines
 * (Prettier wraps a long one that way). A line that starts with `#` is a comment (the notice of an adapted file). Throws with
 * the line for anything else.
 */
export function parseHeader(lines: readonly string[]): Record<string, string | string[]> {
  const header: Record<string, string | string[]> = {};
  let list: string[] | null = null;
  const joined: string[] = [];
  for (const line of lines) {
    const open = joined.at(-1);
    const unclosed = open !== undefined && /^[a-z][a-z0-9_-]*:\s*\[[^\]]*$/.test(open);
    const opens = open !== undefined && /^[a-z][a-z0-9_-]*:\s*$/.test(open);
    if (open !== undefined && (unclosed || (opens && line.trim().startsWith('[')))) {
      joined[joined.length - 1] = `${open} ${line.trim()}`;
    } else {
      joined.push(line);
    }
  }
  for (const line of joined) {
    if (line.trim() === '' || line.trim().startsWith('#')) continue;
    const item = /^\s+-\s+(.*)$/.exec(line);
    if (item !== null && list !== null) {
      list.push(unquote(item[1] as string));
      continue;
    }
    // A key may hold `-` for the workflow headers (`sub-workflows`); craft headers use `_`.
    const pair = /^([a-z][a-z0-9_-]*):\s*(.*)$/.exec(line);
    if (pair === null) throw new Error(`the header line "${line.trim()}" is not "key: value"`);
    const [, key, raw] = pair as unknown as [string, string, string];
    const value = raw.trim();
    if (value === '') {
      list = [];
      header[key] = list;
    } else if (value.startsWith('[') && value.endsWith(']')) {
      list = null;
      header[key] = value
        .slice(1, -1)
        .split(',')
        .map(unquote)
        .filter((entry) => entry !== '');
    } else {
      list = null;
      header[key] = unquote(value);
    }
  }
  return header;
}

function markdownFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.endsWith('.md') &&
        entry.name !== 'README.md' &&
        !entry.name.startsWith('.'),
    )
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

function idOf(dir: string, file: string): string {
  return relative(dir, file).split(sep).join('/').replace(/\.md$/, '');
}

function kindOfFolder(id: string): CraftKind | undefined {
  const folder = id.split('/')[0];
  return (Object.keys(CRAFT_KINDS) as CraftKind[]).find((kind) => CRAFT_KINDS[kind] === folder);
}

function schemaProblem(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join('.') || 'header'}: ${issue.message}`)
    .join('; ');
}

/**
 * Reads one shipped note and checks its header: the schema, an id that is its path, and a kind
 * that matches its folder.
 */
export function readShippedNote(dir: string, file: string): CraftNote {
  const hint = 'fix the header of the note (see craft/README.md)';
  const { header, body } = splitNote(readFileSync(file, 'utf8'));
  if (header === null) throw new CraftError(file, 'the note has no --- header', hint);
  let raw: Record<string, string | string[]>;
  try {
    raw = parseHeader(header);
  } catch (error) {
    throw new CraftError(file, (error as Error).message, hint);
  }
  const parsed = shippedCraftHeader.safeParse(raw);
  if (!parsed.success) throw new CraftError(file, schemaProblem(parsed.error), hint);
  const id = idOf(dir, file);
  const meta = parsed.data;
  if (meta.id !== id) throw new CraftError(file, `the id "${meta.id}" must be "${id}"`, hint);
  if (kindOfFolder(id) !== meta.kind) {
    throw new CraftError(file, `a ${meta.kind} note goes in ${CRAFT_KINDS[meta.kind]}/`, hint);
  }
  return {
    id,
    kind: meta.kind,
    title: meta.title,
    verified: meta.verified,
    sources: meta.sources,
    models: meta.models ?? [],
    parts: [{ layer: 'shipped', path: file }],
    text: body,
  };
}

function readLayerNote(
  dir: string,
  file: string,
): { id: string; meta: LayerCraftHeader; body: string } {
  const hint = 'fix the header of the note, or remove the file';
  const { header, body } = splitNote(readFileSync(file, 'utf8'));
  let raw: Record<string, string | string[]> = {};
  try {
    if (header !== null) raw = parseHeader(header);
  } catch (error) {
    throw new CraftError(file, (error as Error).message, hint);
  }
  const parsed = layerCraftHeader.safeParse(raw);
  if (!parsed.success) throw new CraftError(file, schemaProblem(parsed.error), hint);
  const id = idOf(dir, file);
  if (!craftNoteId.safeParse(id).success) {
    throw new CraftError(
      file,
      `the path "${id}" is not a note id`,
      'use lowercase letters, digits, dots and - in the file and folder names',
    );
  }
  if (parsed.data.id !== undefined && parsed.data.id !== id) {
    throw new CraftError(file, `the id "${parsed.data.id}" must be "${id}"`, hint);
  }
  return { id, meta: parsed.data, body };
}

function firstHeading(text: string): string | undefined {
  return /^# (.+)$/m.exec(text)?.[1]?.trim();
}

function joinLayer(
  note: CraftNote | undefined,
  layer: Exclude<CraftLayer, 'shipped'>,
  file: string,
  read: { id: string; meta: LayerCraftHeader; body: string },
): CraftNote {
  const { id, meta, body } = read;
  if (note === undefined) {
    const kind = meta.kind ?? kindOfFolder(id);
    if (kind === undefined) {
      throw new CraftError(
        file,
        'a new note needs a kind',
        `put it in a kind folder (${Object.values(CRAFT_KINDS).join(', ')}) or add "kind:" to its header`,
      );
    }
    return {
      id,
      kind,
      title: meta.title ?? firstHeading(body) ?? id,
      verified: meta.verified ?? null,
      sources: meta.sources ?? [],
      models: meta.models ?? [],
      parts: [{ layer, path: file }],
      text: body,
    };
  }
  const merge = meta.merge ?? 'append';
  const parts = [...note.parts, { layer, path: file, merge }];
  if (merge === 'replace') {
    return {
      ...note,
      title: meta.title ?? firstHeading(body) ?? note.title,
      verified: meta.verified ?? null,
      sources: meta.sources ?? [],
      models: meta.models ?? note.models,
      parts,
      text: body,
    };
  }
  return {
    ...note,
    sources: [...note.sources, ...(meta.sources ?? [])],
    parts,
    text: `${note.text}\n\n## ${LAYER_HEADINGS[layer]}\n\n${body}`,
  };
}

/**
 * The shipped `craft/` folder of this install.
 */
export function shippedCraftDir(): string {
  return findInstalledFile(import.meta.url, 'craft');
}

/**
 * The craft folder of a project.
 */
export function projectCraftDir(projectDir: string): string {
  return join(projectDir, STUDIO_DIR, 'craft');
}

/*
 * The order of the library. The first localeCompare of a process starts the ICU collator, which
 * takes several ms, so a read of the library sorts only when a layer adds a note.
 */
function byId(a: CraftNote, b: CraftNote): number {
  return a.id.localeCompare(b.id);
}

/**
 * Reads and checks every note of a shipped `craft/` folder, sorted by id. Throws a CraftError
 * that names the file for a note that does not parse or fit its header schema.
 */
export function readShippedCraft(dir: string): CraftNote[] {
  return markdownFiles(dir)
    .map((file) => readShippedNote(dir, file))
    .sort(byId);
}

/*
 * The shipped notes as the build read them with `readShippedCraft` (scripts/cli-bundle.mjs), each
 * part path relative to `craft/` with `/`. The bundle has them compiled in, so a read of the
 * library does not read and parse every shipped file again; the source run (the tests that run
 * commands in-process) has no build and reads the folder.
 */
declare const __MYCS_CRAFT__: CraftNote[] | undefined;

/**
 * The notes of this install's shipped `craft/` folder `dir`: the ones compiled into the bundle,
 * with their part paths under `dir`, else read from `dir`.
 */
export function shippedCraftNotes(dir: string): CraftNote[] {
  if (typeof __MYCS_CRAFT__ === 'undefined') return readShippedCraft(dir);
  return __MYCS_CRAFT__.map((note) => ({
    ...note,
    parts: note.parts.map((part) => ({ ...part, path: join(dir, part.path) })),
  }));
}

/**
 * Loads and merges the library: the shipped notes (read from `roots.shipped`, unless `shipped`
 * gives them sorted by id), then the studio home's, then the project's, each in file name order.
 * A layer folder that does not exist is not read. Returns the notes sorted by id. Throws a
 * CraftError that names the file for a note that does not parse or fit its header schema.
 */
export function loadCraft(
  roots: CraftRoots,
  shipped: readonly CraftNote[] = readShippedCraft(roots.shipped),
): CraftNote[] {
  const notes = new Map<string, CraftNote>();
  for (const note of shipped) notes.set(note.id, note);
  // A note that joins one before it keeps its place; only a new note can break the order.
  let added = false;
  const layers: [Exclude<CraftLayer, 'shipped'>, string][] = [
    ['home', join(roots.home, 'craft')],
    ['project', projectCraftDir(roots.projectDir)],
  ];
  for (const [layer, dir] of layers) {
    for (const file of markdownFiles(dir)) {
      const read = readLayerNote(dir, file);
      const note = notes.get(read.id);
      if (note === undefined) added = true;
      notes.set(read.id, joinLayer(note, layer, file, read));
    }
  }
  const merged = [...notes.values()];
  return added ? merged.sort(byId) : merged;
}

/**
 * Finds the note a name points to: its id (`engines/seedance`), its file name when only one note
 * has it (`seedance`), or a stage (`W5` is the stage guide whose name starts with `w5-`). Returns
 * the note, or the ids that the name could mean when there is not exactly one.
 */
export function findNote(
  notes: readonly CraftNote[],
  name: string,
): { note: CraftNote } | { candidates: string[] } {
  const exact = notes.find((note) => note.id === name.replace(/\.md$/, ''));
  if (exact !== undefined) return { note: exact };
  const wanted = name.toLowerCase();
  const stage = /^w[0-7]$/.test(wanted)
    ? notes.filter((note) => note.kind === 'stage' && baseName(note.id).startsWith(`${wanted}-`))
    : [];
  const matches = stage.length > 0 ? stage : notes.filter((note) => baseName(note.id) === wanted);
  return matches.length === 1 && matches[0] !== undefined
    ? { note: matches[0] }
    : { candidates: matches.map((note) => note.id) };
}

function baseName(id: string): string {
  return id.split('/').pop() ?? id;
}

/**
 * The number of days after which an engine note counts as stale.
 */
export const ENGINE_NOTE_MAX_DAYS = 90;

/**
 * What the staleness check reads of one model of the model list.
 */
export interface ModelFacts {
  /**
   * The model id.
   */
  id: string;
  /**
   * The day the model entry was last checked; a later day than the note's means the entry changed.
   */
  checked: string;
}

/**
 * Why one engine note is stale.
 */
export interface StaleNote {
  /**
   * The note id.
   */
  id: string;
  /**
   * The reasons, one per finding.
   */
  reasons: string[];
}

const DAY_MS = 86_400_000;

/**
 * Returns the engine notes that are stale: a note verified more than `ENGINE_NOTE_MAX_DAYS` days
 * before `now`, or with no verified date; a note that names a model the model list does not have;
 * and a note whose model entry was checked after the note was verified (the entry changed). Also
 * returns the models that no engine note covers, by id.
 */
export function staleEngineNotes(
  notes: readonly CraftNote[],
  models: readonly ModelFacts[],
  now: Date,
): { stale: StaleNote[]; uncovered: string[] } {
  const byId = new Map(models.map((model) => [model.id, model]));
  const engines = notes.filter((note) => note.kind === 'engine');
  const stale = engines.flatMap((note): StaleNote[] => {
    const reasons: string[] = [];
    if (note.verified === null) {
      reasons.push('no verified date');
    } else {
      const days = Math.floor((now.getTime() - Date.parse(note.verified)) / DAY_MS);
      if (days > ENGINE_NOTE_MAX_DAYS) reasons.push(`verified ${note.verified}, ${days} days ago`);
    }
    for (const id of note.models) {
      const model = byId.get(id);
      if (model === undefined) reasons.push(`model ${id} is not in the model list`);
      else if (note.verified !== null && model.checked > note.verified) {
        reasons.push(`model ${id} changed on ${model.checked}, after ${note.verified}`);
      }
    }
    return reasons.length === 0 ? [] : [{ id: note.id, reasons }];
  });
  const covered = new Set(engines.flatMap((note) => note.models));
  const uncovered = models.map((model) => model.id).filter((id) => !covered.has(id));
  return { stale, uncovered };
}
