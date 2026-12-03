import { type Command, Option } from 'commander';
import { addLesson, promoteLesson } from '../../core/actions/learn.js';
import { type Lesson, readLayerLessons, shippedCandidate } from '../../core/lessons.js';
import type { Author, CraftLayerName, LessonSource } from '../../core/schema/event.js';
import { projectContext, runContext } from '../context.js';
import { byOption, example } from '../help.js';
import { CliError, Refusal, parseNonEmpty, printJson } from '../output.js';

interface AddOptions {
  note?: string;
  layer: CraftLayerName;
  fromNote?: string;
  fromCheck?: string;
  by: Author;
}

function sourceOf(options: AddOptions): LessonSource {
  if (options.fromNote !== undefined && options.fromCheck !== undefined) {
    throw new CliError(
      'a lesson comes from one source',
      'pass --from-note or --from-check, not both',
    );
  }
  if (options.fromNote !== undefined) return { kind: 'note', note: options.fromNote };
  if (options.fromCheck !== undefined) return { kind: 'check', check: options.fromCheck };
  return { kind: 'agent' };
}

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
 * Registers `mycs learn add`, `mycs learn list` and `mycs learn promote`: lessons in the
 * project's and the studio home's craft layers, which `mycs craft show` merges in.
 */
export function register(program: Command): void {
  const learn = program
    .command('learn')
    .description(
      'Write a lesson from this run to a craft note, list the lessons, or move one to your studio home',
    );

  const add = learn
    .command('add')
    .description(
      'Write one lesson (a rule another job can follow) to a craft note of the project, or of your studio home with --by user',
    )
    .argument('<text>', 'the rule, one line, in generic terms (no names, keys or client material)')
    .option(
      '--note <id>',
      'the craft note it joins, such as engines/seedance or gotchas/clips (default: gotchas/<workflow>)',
      parseNonEmpty,
    )
    .addOption(
      new Option('--layer <layer>', 'project, or home for every job of the user (the user decides)')
        .choices(['project', 'home'])
        .default('project'),
    )
    .option('--from-note <id>', 'the review note it was learned from (nt_...)', parseNonEmpty)
    .option(
      '--from-check <id>',
      'the check it was learned from, such as a reviewer finding (ck_...)',
      parseNonEmpty,
    )
    .addOption(byOption())
    .action((text: string, options: AddOptions, self: Command) => {
      const context = runContext(self);
      const result = addLesson(context, {
        run: context.run,
        text,
        ...(options.note === undefined ? {} : { note: options.note }),
        layer: options.layer,
        from: sourceOf(options),
        by: options.by,
      });
      if ('refused' in result) throw new Refusal(result.code, result.message);
      const { lesson } = result;
      printJson({
        run: context.run,
        lesson: lesson.lesson,
        note: lesson.note,
        layer: lesson.layer,
        result: result.result,
        runs: lesson.runs,
        file: lesson.file,
        event: result.event,
      });
    });
  example(
    add,
    'mycs learn add "Put captions at the top when the speaker sits low in the frame" --from-note nt_01',
    'mycs learn add "Strip the sound track the model adds before the mix" --note engines/wan --from-check ck_02',
  );

  const list = learn
    .command('list')
    .description('List the lessons of the project and the studio home layers, with their ids')
    .addOption(new Option('--layer <layer>', 'one layer only').choices(['project', 'home']))
    .option('--json', 'print the lessons as JSON for agents and scripts')
    .action((options: { layer?: CraftLayerName; json?: boolean }, self: Command) => {
      const context = projectContext(self);
      const terms = context.settings.share?.private_terms ?? [];
      const layers: CraftLayerName[] =
        options.layer === undefined ? ['project', 'home'] : [options.layer];
      const lessons = layers.flatMap((layer) => readLayerLessons(layer, context));
      if (options.json) {
        printJson({ lessons: lessons.map((lesson) => view(lesson, terms)) });
        return;
      }
      const lines = lessons.map(
        (lesson) =>
          `${lesson.lesson}  ${lesson.layer}  ${lesson.note}  ${lesson.text}  (${lesson.runs.length} ${lesson.runs.length === 1 ? 'run' : 'runs'})`,
      );
      process.stdout.write(`${lines.length === 0 ? 'No lessons.' : lines.join('\n')}\n`);
    });
  example(list, 'mycs learn list --layer project --json');

  const promote = learn
    .command('promote')
    .description(
      'Move a project lesson to your studio home, so every later job reads it (the user decides); it never edits the shipped notes',
    )
    .argument('<lesson>', 'the lesson id (ls_...) that mycs learn list prints')
    .addOption(byOption())
    .action((lesson: string, options: { by: Author }, self: Command) => {
      const context = runContext(self);
      const result = promoteLesson(context, {
        run: context.run,
        lesson,
        by: options.by,
        privateTerms: context.settings.share?.private_terms ?? [],
      });
      if ('refused' in result) throw new Refusal(result.code, result.message);
      printJson({
        run: context.run,
        lesson: result.lesson.lesson,
        note: result.lesson.note,
        layer: 'home',
        runs: result.lesson.runs,
        file: result.lesson.file,
        event: result.event,
        shipped: result.shipped,
      });
    });
  example(promote, 'mycs learn promote ls_1a2b3c4d --by user');
}
