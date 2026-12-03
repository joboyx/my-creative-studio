import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { projectCraftDir, splitNote } from './craft.js';
import { CRAFT_KINDS, type CraftKind, craftNoteId } from './schema/craft.js';
import type { CraftLayerName, LessonSource } from './schema/event.js';
import { redactText } from './secrets.js';

/**
 * Lessons: one-line rules learned in a run, written as list items of a craft note in the
 * project layer (`.my-creative-studio/craft/`) or the studio home layer (`<home>/craft/`), so
 * `mycs craft show` merges them with the shipped note. The Markdown file is the only record of a
 * lesson; each item ends with its id, where it came from, the day it was checked and the runs
 * that taught it:
 *
 * `- Strip the sound track the model adds before the mix. _(ls_1a2b3c4d · review note nt_01 · 2026-12-03 · runs: launch-cut/r1)_`
 *
 * The id is a hash of the note and the text, so the same rule has the same id in every layer and
 * a second run that learns it again adds its run to the item instead of a new item.
 *
 * @module
 */

/**
 * The most lessons one note holds in one layer; `mycs learn add` refuses more (`lesson_cap`).
 */
export const MAX_LESSONS_PER_NOTE = 20;

/**
 * The shortest and longest lesson text, in characters.
 */
export const LESSON_TEXT_LIMITS = { min: 12, max: 400 } as const;

/**
 * The fewest runs a home lesson needs to be a candidate for the shipped notes.
 */
export const SHIPPED_MIN_RUNS = 2;

/**
 * One lesson as a layer file holds it.
 */
export interface Lesson {
  /**
   * The lesson id (`ls_` and 8 hex digits).
   */
  lesson: string;
  /**
   * The craft note id the lesson belongs to (`gotchas/clips`).
   */
  note: string;
  /**
   * The layer.
   */
  layer: CraftLayerName;
  /**
   * The rule.
   */
  text: string;
  /**
   * Where it came from, as the item says it (`review note nt_01`, `check ck_02`, `agent`).
   */
  from: string;
  /**
   * The day it was checked against its source.
   */
  verified: string;
  /**
   * The runs that taught it, as `<project folder name>/<run id>`.
   */
  runs: string[];
  /**
   * The file of the note in its layer.
   */
  file: string;
}

/**
 * The folders of the two writable layers.
 */
export interface LessonRoots {
  /**
   * The project folder.
   */
  projectDir: string;
  /**
   * The studio home folder.
   */
  home: string;
}

/**
 * The craft folder of a layer.
 */
export function layerDir(layer: CraftLayerName, roots: LessonRoots): string {
  return layer === 'home' ? join(roots.home, 'craft') : projectCraftDir(roots.projectDir);
}

function normalized(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[.!]+$/, '');
}

/**
 * The id of a lesson: `ls_` and the first 8 hex digits of the SHA-256 of its note id and its
 * text (lower case, spaces folded, without an end period).
 */
export function lessonIdOf(note: string, text: string): string {
  const hash = createHash('sha256')
    .update(`${note}\n${normalized(text)}`)
    .digest('hex');
  return `ls_${hash.slice(0, 8)}`;
}

/**
 * How an item names where a lesson came from.
 */
export function sourceText(source: LessonSource): string {
  if (source.kind === 'note') return `review note ${source.note}`;
  if (source.kind === 'check') return `check ${source.check}`;
  return 'agent';
}

const ITEM =
  /^- (?<text>.+) _\((?<id>ls_[0-9a-f]{8}) · (?<from>[^·]+) · (?<date>\d{4}-\d{2}-\d{2}) · runs: (?<runs>[^)]*)\)_\s*$/;

function itemLine(lesson: Omit<Lesson, 'file' | 'layer' | 'note'>): string {
  return `- ${lesson.text} _(${lesson.lesson} · ${lesson.from} · ${lesson.verified} · runs: ${lesson.runs.join(', ')})_`;
}

function noteIdOf(dir: string, file: string): string {
  return relative(dir, file).split(sep).join('/').replace(/\.md$/, '');
}

function markdownFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md') && entry.name !== 'README.md')
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

/**
 * Reads the lessons of one note file of a layer, in file order.
 */
export function readNoteLessons(file: string, layer: CraftLayerName, note: string): Lesson[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .flatMap((line): Lesson[] => {
      const match = ITEM.exec(line)?.groups;
      if (match === undefined) return [];
      return [
        {
          lesson: match['id'] as string,
          note,
          layer,
          text: (match['text'] as string).trim(),
          from: (match['from'] as string).trim(),
          verified: match['date'] as string,
          runs: (match['runs'] as string)
            .split(',')
            .map((run) => run.trim())
            .filter(Boolean),
          file,
        },
      ];
    });
}

/**
 * Reads every lesson of a layer, by note id and then file order.
 */
export function readLayerLessons(layer: CraftLayerName, roots: LessonRoots): Lesson[] {
  const dir = layerDir(layer, roots);
  return markdownFiles(dir).flatMap((file) => readNoteLessons(file, layer, noteIdOf(dir, file)));
}

/*
 * The names of environment variables that hold credentials: a value of one of them in a lesson
 * is a secret, whatever the provider.
 */
const SECRET_NAME = /(KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL)/i;

/*
 * Text that looks like a credential: provider key prefixes, cloud access keys, private key
 * blocks, and long unbroken runs of letters and digits.
 */
const SECRET_SHAPES = [
  /\bsk-[A-Za-z0-9_-]{16,}/,
  /\br8_[A-Za-z0-9]{20,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /[A-Za-z0-9_+=]{40,}/,
];

/**
 * Returns why a lesson text cannot be written, or null: it must be one line of
 * `LESSON_TEXT_LIMITS` characters, and hold no credential (a value of a key, token, secret or
 * password variable of the environment, a key this process read, or text shaped like a key).
 */
export function lessonTextProblem(
  text: string,
  env: NodeJS.ProcessEnv = process.env,
): { code: 'lesson_text' | 'secret_in_lesson'; message: string } | null {
  const trimmed = text.trim();
  if (/[\r\n]/.test(trimmed)) {
    return {
      code: 'lesson_text',
      message:
        'A lesson is one line: one rule another job can follow. Write it as one sentence and run the command again.',
    };
  }
  if (trimmed.length < LESSON_TEXT_LIMITS.min || trimmed.length > LESSON_TEXT_LIMITS.max) {
    return {
      code: 'lesson_text',
      message: `A lesson is ${LESSON_TEXT_LIMITS.min} to ${LESSON_TEXT_LIMITS.max} characters; this one has ${trimmed.length}. Write one specific rule and run the command again.`,
    };
  }
  const values = Object.entries(env).flatMap(([name, value]) =>
    SECRET_NAME.test(name) && value !== undefined && value.trim().length >= 8 ? [value.trim()] : [],
  );
  if (
    values.some((value) => trimmed.includes(value)) ||
    redactText(trimmed) !== trimmed ||
    SECRET_SHAPES.some((shape) => shape.test(trimmed))
  ) {
    return {
      code: 'secret_in_lesson',
      message:
        'The lesson holds a key, token or other credential, and a lesson must never hold one. Take it out (name the setting, not its value) and run the command again.',
    };
  }
  return null;
}

/**
 * Returns why a note id cannot take a lesson in a layer, or null. A taste note (`taste/…`)
 * holds the user's own preferences and lives only in the studio home; a new note must sit in a
 * kind folder so `mycs craft show` knows its kind.
 */
export function lessonNoteProblem(
  note: string,
  layer: CraftLayerName,
  known: ReadonlySet<string>,
): { code: 'wrong_layer' | 'unknown_note'; message: string } | null {
  if (!craftNoteId.safeParse(note).success) {
    return {
      code: 'unknown_note',
      message: `"${note}" is not a note id: use lowercase path words such as gotchas/clips or engines/seedance.`,
    };
  }
  const folder = note.split('/')[0];
  if (folder === CRAFT_KINDS.taste && layer !== 'home') {
    return {
      code: 'wrong_layer',
      message: `A taste note holds the user's own preferences and lives only in the studio home: ask the user, then run it again with --layer home --by user.`,
    };
  }
  const kinds = Object.values(CRAFT_KINDS) as string[];
  if (
    !known.has(note) &&
    (folder === undefined || !kinds.includes(folder) || !note.includes('/'))
  ) {
    return {
      code: 'unknown_note',
      message: `There is no craft note "${note}": add the lesson to a note that exists (mycs craft list), or start a new one in a kind folder, such as gotchas/<job>.`,
    };
  }
  return null;
}

function kindOf(note: string): CraftKind | undefined {
  const folder = note.split('/')[0];
  return (Object.keys(CRAFT_KINDS) as CraftKind[]).find((kind) => CRAFT_KINDS[kind] === folder);
}

/**
 * What `writeLesson` did: `added` a new item, `seen` a known item again in a new run (its run
 * was added), or `unchanged` (the item already names this run).
 */
export type LessonWrite = { result: 'added' | 'seen' | 'unchanged'; lesson: Lesson };

/**
 * Writes one lesson to the note file of a layer: a new item, or the run added to the item of the
 * same lesson. A new file for a note the studio does not ship gets a header with its kind, title
 * and day; a file that joins a shipped note needs none.
 * Refuses (returns `lesson_cap`) a new item past `MAX_LESSONS_PER_NOTE`. The caller checks the
 * text, the note and the authority first.
 */
export function writeLesson(
  roots: LessonRoots,
  input: {
    layer: CraftLayerName;
    note: string;
    text: string;
    from: string;
    run: string;
    day: string;
    shipped: ReadonlySet<string>;
  },
): LessonWrite | { code: 'lesson_cap'; message: string } {
  const dir = layerDir(input.layer, roots);
  const file = join(dir, `${input.note}.md`);
  const lessons = readNoteLessons(file, input.layer, input.note);
  const id = lessonIdOf(input.note, input.text);
  const existing = lessons.find((lesson) => lesson.lesson === id);
  if (existing !== undefined) {
    if (existing.runs.includes(input.run)) return { result: 'unchanged', lesson: existing };
    const seen = { ...existing, runs: [...existing.runs, input.run], verified: input.day };
    replaceItem(file, existing.lesson, itemLine(seen));
    return { result: 'seen', lesson: seen };
  }
  if (lessons.length >= MAX_LESSONS_PER_NOTE) {
    return {
      code: 'lesson_cap',
      message: `${input.note} holds ${lessons.length} lessons in the ${input.layer} layer, the most one note keeps. Merge or remove old ones in ${file}, or put this lesson under another note with --note.`,
    };
  }
  const lesson: Lesson = {
    lesson: id,
    note: input.note,
    layer: input.layer,
    text: input.text.trim(),
    from: input.from,
    verified: input.day,
    runs: [input.run],
    file,
  };
  mkdirSync(dirname(file), { recursive: true });
  if (!existsSync(file)) {
    const head = input.shipped.has(input.note)
      ? []
      : [
          '---',
          `kind: ${kindOf(input.note) ?? 'gotcha'}`,
          `title: 'Lessons: ${input.note.split('/').pop()}'`,
          `verified: ${input.day}`,
          'sources:',
          '  - mycs learn add',
          '---',
          '',
        ];
    writeFileSync(file, [...head, itemLine(lesson), ''].join('\n'));
  } else {
    const text = readFileSync(file, 'utf8');
    writeFileSync(file, `${text.endsWith('\n') ? text : `${text}\n`}${itemLine(lesson)}\n`);
  }
  return { result: 'added', lesson };
}

function replaceItem(file: string, id: string, line: string | null): void {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  const next = lines.flatMap((entry) => {
    if (ITEM.exec(entry)?.groups?.['id'] !== id) return [entry];
    return line === null ? [] : [line];
  });
  writeFileSync(file, next.join('\n'));
}

/**
 * Takes the item of a lesson out of its layer file. A file left with no text but its header is
 * removed, so `mycs craft show` does not print an empty layer section.
 */
export function removeLesson(lesson: Lesson): void {
  replaceItem(lesson.file, lesson.lesson, null);
  if (splitNote(readFileSync(lesson.file, 'utf8')).body === '') rmSync(lesson.file);
}

/**
 * Whether a home lesson is a candidate for the shipped notes, and why. A candidate was learned in
 * `SHIPPED_MIN_RUNS` runs or more, is not a taste note, and holds none of the user's
 * `share.private_terms`. The studio never writes its shipped notes: a candidate reaches them
 * only through a pull request to the studio's repository.
 */
export function shippedCandidate(
  lesson: Pick<Lesson, 'note' | 'text' | 'runs' | 'layer'>,
  privateTerms: readonly string[],
): { candidate: boolean; why: string[] } {
  const why: string[] = [];
  if (lesson.layer !== 'home') why.push('it is a project lesson; only a home lesson can be shared');
  if (lesson.runs.length < SHIPPED_MIN_RUNS) {
    why.push(`learned in ${lesson.runs.length} run, needs ${SHIPPED_MIN_RUNS} or more`);
  }
  if (lesson.note.split('/')[0] === CRAFT_KINDS.taste) {
    why.push("a taste note is the user's own and never leaves the studio home");
  }
  const lower = lesson.text.toLowerCase();
  const term = privateTerms.findIndex(
    (entry) => entry !== '' && lower.includes(entry.toLowerCase()),
  );
  if (term !== -1) why.push(`it holds share.private_terms[${term}]`);
  return { candidate: why.length === 0, why };
}

/**
 * How a home lesson reaches the shipped notes; the CLI prints it, it never does it.
 */
export function shippedHow(note: string): string {
  return `The studio never edits its shipped notes. To share this lesson with every user, open a pull request to the my-creative-studio repository that adds it to craft/${note}.md in your own words, after a check for private names; mycs learn list --layer home --json marks the candidates.`;
}
