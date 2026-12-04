import { basename } from 'node:path';
import { loadCraft, shippedCraftDir, shippedCraftNotes } from '../craft.js';
import { InputError } from '../input-error.js';
import {
  type Lesson,
  lessonIdOf,
  lessonNoteProblem,
  lessonTextProblem,
  readLayerLessons,
  removeLesson,
  shippedCandidate,
  shippedHow,
  sourceText,
  writeLesson,
} from '../lessons.js';
import { withLogLock } from '../log-lock.js';
import { readEvents } from '../log.js';
import { fold } from '../projection.js';
import type { Author, CraftLayerName, EventInputOf, LessonSource } from '../schema/event.js';
import { writeWrapFiles } from '../wrap-files.js';
import { type Refused, type WriterContext, checkWrite, refused, writeEvent } from '../writer.js';

/**
 * A lesson to write.
 */
export interface LessonRequest {
  /**
   * The run it was learned in.
   */
  run: string;
  /**
   * The rule, one line.
   */
  text: string;
  /**
   * The craft note it joins; default `gotchas/<workflow>` (`gotchas/general` with no workflow).
   */
  note?: string;
  /**
   * The layer: the project (default) or the studio home (the user's call).
   */
  layer: CraftLayerName;
  /**
   * What it was learned from.
   */
  from: LessonSource;
  /**
   * Who writes it.
   */
  by: Author;
}

/**
 * The outcome of a lesson write: `added`, `seen` (a known lesson learned again in a new run) or
 * `unchanged` (it already names this run; nothing was written).
 */
export interface LessonResult {
  /**
   * What happened.
   */
  result: 'added' | 'seen' | 'unchanged';
  /**
   * The lesson as its layer file holds it now.
   */
  lesson: Lesson;
  /**
   * The id of the `lesson.add` event, or null when nothing was written.
   */
  event: string | null;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/*
 * The ids of every note of the merged library, and of the notes the studio ships.
 */
function noteIds(context: WriterContext): { known: Set<string>; shipped: Set<string> } {
  const shipped = shippedCraftDir();
  const notes = loadCraft(
    { shipped, home: context.home, projectDir: context.projectDir },
    shippedCraftNotes(shipped),
  );
  return {
    known: new Set(notes.map((note) => note.id)),
    shipped: new Set(
      notes.filter((note) => note.parts[0]?.layer === 'shipped').map((note) => note.id),
    ),
  };
}

/**
 * Writes a lesson to a craft layer and records `lesson.add` in the run, under the log lock. In
 * order, it refuses: a text that is not one line of the right length (`lesson_text`) or holds a
 * credential (`secret_in_lesson`); a taste note outside the studio home (`wrong_layer`) or a note
 * that does not exist outside a kind folder (`unknown_note`); a home lesson the agent writes
 * (`needs_user`, see `rules/authority.ts`); a note that is full (`lesson_cap`). It throws an
 * InputError when the review note or check it names is not in the run: a lesson is checked
 * against its source before it is written. A lesson in an ended run writes the wrap files again.
 */
export function addLesson(context: WriterContext, request: LessonRequest): LessonResult | Refused {
  return withLogLock(context.projectDir, () => {
    const state = fold(readEvents(context.projectDir), request.run);
    const textProblem = lessonTextProblem(request.text);
    if (textProblem !== null) return refused(textProblem.code, textProblem.message);
    const note = request.note ?? `gotchas/${state.workflow ?? 'general'}`;
    const { known, shipped } = noteIds(context);
    const noteProblem = lessonNoteProblem(note, request.layer, known);
    if (noteProblem !== null) return refused(noteProblem.code, noteProblem.message);
    const { from } = request;
    if (from.kind === 'note' && state.notes[from.note] === undefined) {
      throw new InputError(
        `no review note "${from.note}" in run ${request.run}`,
        'use a note id that mycs note list --json prints',
      );
    }
    if (from.kind === 'check' && state.checks[from.check] === undefined) {
      throw new InputError(
        `no check "${from.check}" in run ${request.run}`,
        'use a check id that mycs status --json or mycs wrap --json prints',
      );
    }
    const text = request.text.trim();
    const event: EventInputOf<'lesson.add'> = {
      run: request.run,
      by: request.by,
      type: 'lesson.add',
      data: { lesson: lessonIdOf(note, text), note, layer: request.layer, text, from },
    };
    const refusal = checkWrite(context, event);
    if (refusal !== null) return refusal;
    const written = writeLesson(context, {
      layer: request.layer,
      note,
      text,
      from: sourceText(from),
      run: `${basename(context.projectDir)}/${request.run}`,
      day: today(),
      shipped,
    });
    if ('code' in written) return refused(written.code, written.message);
    if (written.result === 'unchanged') return { ...written, event: null };
    const added = writeEvent(context, event);
    if ('refused' in added) return added;
    if (state.ended) writeWrapFiles(context.projectDir, request.run);
    return { ...written, event: added.event.id };
  });
}

/**
 * The outcome of a promote: the lesson as the studio home holds it now, and whether it is a
 * candidate for the shipped notes, with how it gets there.
 */
export interface PromoteResult {
  /**
   * The home lesson.
   */
  lesson: Lesson;
  /**
   * The id of the `lesson.promote` event.
   */
  event: string;
  /**
   * Whether it is a candidate for the shipped notes, why not, and how it gets there.
   */
  shipped: { candidate: boolean; why: string[]; how: string };
}

/**
 * Moves a project lesson to the studio home layer, under the log lock: the home note gets the
 * item (or the project's runs, when it holds the same lesson already), the project file loses
 * it, and `lesson.promote` is recorded in the run. Only the user may (`needs_user` for the
 * agent). Refused with `lesson_cap` when the home note is full. Throws an InputError for a lesson
 * id the project layer does not hold. It never writes the shipped notes: the result says whether
 * the lesson is a candidate for them and how it gets there.
 */
export function promoteLesson(
  context: WriterContext,
  request: { run: string; lesson: string; by: Author; privateTerms: readonly string[] },
): PromoteResult | Refused {
  return withLogLock(context.projectDir, () => {
    const found = readLayerLessons('project', context).find(
      (lesson) => lesson.lesson === request.lesson,
    );
    if (found === undefined) {
      throw new InputError(
        `no lesson "${request.lesson}" in this project's craft layer`,
        'use a lesson id that mycs learn list --layer project --json prints',
      );
    }
    const event: EventInputOf<'lesson.promote'> = {
      run: request.run,
      by: request.by,
      type: 'lesson.promote',
      data: { lesson: found.lesson, note: found.note, to: 'home' },
    };
    const refusal = checkWrite(context, event);
    if (refusal !== null) return refusal;
    const { shipped } = noteIds(context);
    let home: Lesson | undefined;
    for (const run of found.runs) {
      const written = writeLesson(context, {
        layer: 'home',
        note: found.note,
        text: found.text,
        from: found.from,
        run,
        day: today(),
        shipped,
      });
      if ('code' in written) return refused(written.code, written.message);
      home = written.lesson;
    }
    if (home === undefined) {
      throw new InputError(
        `the lesson ${found.lesson} names no run in ${found.file}`,
        'fix its item: it ends with "runs: <project>/<run>"',
      );
    }
    removeLesson(found);
    const promoted = writeEvent(context, event);
    if ('refused' in promoted) return promoted;
    const state = fold(readEvents(context.projectDir), request.run);
    if (state.ended) writeWrapFiles(context.projectDir, request.run);
    return {
      lesson: home,
      event: promoted.event.id,
      shipped: { ...shippedCandidate(home, request.privateTerms), how: shippedHow(home.note) },
    };
  });
}
