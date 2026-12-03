import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MAX_LESSONS_PER_NOTE,
  lessonIdOf,
  lessonNoteProblem,
  lessonTextProblem,
  readLayerLessons,
  shippedCandidate,
  writeLesson,
} from '../../src/core/lessons.js';
import { makeTempDir, removeTempDir } from '../temp-dir.js';

/*
 * Lessons as items of craft notes: the text and note rules, one item per lesson across runs, the
 * cap per note, and when a home lesson may go to the shipped notes.
 */

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) removeTempDir(dir);
});

function roots() {
  const projectDir = makeTempDir('mycs-lessons-');
  const home = makeTempDir('mycs-lessons-home-');
  dirs.push(projectDir, home);
  return { projectDir, home };
}

const write = (
  where: ReturnType<typeof roots>,
  text: string,
  run = 'talks/r1',
  note = 'gotchas/clips',
) =>
  writeLesson(where, {
    layer: 'project',
    note,
    text,
    from: 'agent',
    run,
    day: '2026-12-03',
    shipped: new Set(['stages/w7-wrap']),
  });

describe('writeLesson', () => {
  it('writes a new note with a header and one item per lesson', () => {
    const where = roots();

    const first = write(where, 'Open on the strongest line of the talk');

    expect(first).toMatchObject({ result: 'added', lesson: { runs: ['talks/r1'] } });
    const file = join(where.projectDir, '.my-creative-studio', 'craft', 'gotchas', 'clips.md');
    expect(readFileSync(file, 'utf8')).toBe(
      [
        '---',
        'kind: gotcha',
        "title: 'Lessons: clips'",
        'verified: 2026-12-03',
        'sources:',
        '  - mycs learn add',
        '---',
        '',
        `- Open on the strongest line of the talk _(${lessonIdOf('gotchas/clips', 'Open on the strongest line of the talk')} · agent · 2026-12-03 · runs: talks/r1)_`,
        '',
      ].join('\n'),
    );
  });

  it('adds a later run to the same lesson, whatever its case and end stop', () => {
    const where = roots();
    write(where, 'Open on the strongest line of the talk');

    const again = write(where, 'open on the strongest line of the talk.', 'talks/r2');
    const same = write(where, 'Open on the strongest line of the talk', 'talks/r2');

    expect(again).toMatchObject({ result: 'seen', lesson: { runs: ['talks/r1', 'talks/r2'] } });
    expect(same).toMatchObject({ result: 'unchanged' });
    expect(readLayerLessons('project', where)).toHaveLength(1);
  });

  it('writes no header for a note the studio ships', () => {
    const where = roots();

    write(where, 'Name the lesson after the stage it helps', 'talks/r1', 'stages/w7-wrap');

    const file = join(where.projectDir, '.my-creative-studio', 'craft', 'stages', 'w7-wrap.md');
    expect(readFileSync(file, 'utf8')).toMatch(/^- Name the lesson after the stage it helps _\(/);
  });

  it('refuses a new lesson past the cap of one note', () => {
    const where = roots();
    for (let index = 0; index < MAX_LESSONS_PER_NOTE; index += 1) {
      write(where, `Rule number ${index} for the clips of a talk`);
    }

    expect(write(where, 'One more rule for the clips of a talk')).toMatchObject({
      code: 'lesson_cap',
    });
    expect(readLayerLessons('project', where)).toHaveLength(MAX_LESSONS_PER_NOTE);
  });
});

describe('lessonTextProblem and lessonNoteProblem', () => {
  it('refuses short, multi-line and credential text', () => {
    // Made-up values, joined at run time so secret scanners do not read them as keys.
    const token = ['made', 'up', 'service', 'value'].join('-');
    const accessKey = ['AKIA', 'EXAMPLE', 'KEY0', '00001'].join('');
    const env = { MY_SERVICE_TOKEN: token };

    expect([
      lessonTextProblem('Too short', env)?.code,
      lessonTextProblem('First line of the rule\nsecond line', env)?.code,
      lessonTextProblem(`Send ${token} with every call to the service`, env)?.code,
      lessonTextProblem(`Use the key ${accessKey} for uploads`, env)?.code,
      lessonTextProblem('Name the setting that holds the key, never its value', env),
    ]).toEqual(['lesson_text', 'lesson_text', 'secret_in_lesson', 'secret_in_lesson', null]);
  });

  it('keeps taste notes in the studio home and new notes in a kind folder', () => {
    const known = new Set(['stages/w7-wrap']);

    expect([
      lessonNoteProblem('taste/captions', 'project', known)?.code,
      lessonNoteProblem('taste/captions', 'home', known),
      lessonNoteProblem('gotchas/new-job', 'project', known),
      lessonNoteProblem('recipes/clips', 'project', known)?.code,
      lessonNoteProblem('Gotchas/Clips', 'project', known)?.code,
      lessonNoteProblem('stages/w7-wrap', 'project', known),
    ]).toEqual(['wrong_layer', null, null, 'unknown_note', 'unknown_note', null]);
  });
});

describe('shippedCandidate', () => {
  it('needs a home lesson from two runs with no private term', () => {
    const lesson = {
      note: 'gotchas/clips',
      layer: 'home' as const,
      text: 'Open on the strongest line of the talk',
      runs: ['talks/r1', 'promo/r3'],
    };

    expect(shippedCandidate(lesson, [])).toEqual({ candidate: true, why: [] });
    expect(shippedCandidate(lesson, ['TALK'])).toEqual({
      candidate: false,
      why: ['it holds share.private_terms[0]'],
    });
    expect(shippedCandidate({ ...lesson, note: 'taste/hooks', runs: ['talks/r1'] }, [])).toEqual({
      candidate: false,
      why: [
        'learned in 1 run, needs 2 or more',
        "a taste note is the user's own and never leaves the studio home",
      ],
    });
  });
});
