import {
  type Lesson,
  type LessonRoots,
  readLayerLessons,
  shippedCandidate,
} from '../core/lessons.js';
import type { CraftLayerName } from '../core/schema/event.js';
import { printJson } from './json-output.js';

/*
 * The output of `mycs learn list`, shared by the command (`commands/learn.ts`) and its fast path
 * (`read-fast.ts`), so both print the same.
 */

function view(lesson: Lesson, privateTerms: readonly string[]) {
  // The file path is local, so the list leaves it out.
  const rest = {
    lesson: lesson.lesson,
    note: lesson.note,
    layer: lesson.layer,
    text: lesson.text,
    from: lesson.from,
    verified: lesson.verified,
    runs: lesson.runs,
  };
  return lesson.layer === 'home'
    ? { ...rest, shipped_candidate: shippedCandidate(lesson, privateTerms).candidate }
    : rest;
}

/**
 * Prints the lessons of the project and studio home layers (or of `layer` only) as
 * `mycs learn list` does: one JSON line with `json`, else one line per lesson. `privateTerms`
 * are the user's `share.private_terms`: a home lesson that names one is no shipped candidate.
 */
export function printLearnList(
  roots: LessonRoots,
  privateTerms: readonly string[],
  options: { layer?: CraftLayerName; json?: boolean },
): void {
  const layers: CraftLayerName[] =
    options.layer === undefined ? ['project', 'home'] : [options.layer];
  const lessons = layers.flatMap((layer) => readLayerLessons(layer, roots));
  if (options.json) {
    printJson({ lessons: lessons.map((lesson) => view(lesson, privateTerms)) });
    return;
  }
  const lines = lessons.map(
    (lesson) =>
      `${lesson.lesson}  ${lesson.layer}  ${lesson.note}  ${lesson.text}  (${lesson.runs.length} ${lesson.runs.length === 1 ? 'run' : 'runs'})`,
  );
  process.stdout.write(`${lines.length === 0 ? 'No lessons.' : lines.join('\n')}\n`);
}
