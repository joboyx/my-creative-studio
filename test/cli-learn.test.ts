import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readEvents } from '../src/core/index.js';
import { cliRunner } from './cli/bundle.js';
import { SLOW } from './slow.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

/*
 * The wrap report and the lessons through the built CLI: `mycs end` writes the wrap files and
 * proposes lessons, `mycs learn add` writes one to the project or (with --by user) the studio
 * home, `mycs learn promote` moves one to the home, and `mycs craft show` merges the layers.
 */

let project: string;
let home: string;

beforeEach(() => {
  project = makeTempDir('mycs-learn-');
  home = makeTempDir('mycs-home-');
});

afterEach(() => {
  removeTempDir(project);
  removeTempDir(home);
});

const cli = cliRunner({ project: () => project, home: () => home });

const LESSON = 'Keep captions above the lower third when the speaker sits low in the frame';

/**
 * A quick Autopilot clips run with one version of clip-1, a reviewer check that failed and then
 * passed, and the user's review note. Returns the ids the lessons point at.
 */
function runWithFindings(): { version: string; check: string; note: string } {
  cli.ok('init');
  cli.ok(
    ...['run', 'start', '--title', 'Talk clips', '--size', 'quick', '--workflow', 'clips'],
    ...['--budget', '0', '--gates', 'autopilot', '--by', 'user'],
  );
  writeFileSync(join(project, 'sources', 'talk.txt'), 'A public-domain talk, as text.');
  const version = cli.ok(
    'asset',
    'add',
    'sources/talk.txt',
    '--licence',
    'own',
    '--source',
    'test',
  )['asset_id'] as string;
  cli.ok('version', 'add', 'clip-1', '--asset', version);
  const check = cli.ok(
    ...['check', 'record', '--asset', version, '--kind', 'reviewed', '--name', 'reviewer'],
    ...['--verdict', 'fail', '--note', 'Captions cover the face at 0:12'],
  )['check'] as string;
  cli.ok(
    ...['check', 'record', '--id', check, '--asset', version, '--kind', 'reviewed'],
    ...['--name', 'reviewer', '--verdict', 'pass'],
  );
  const note = cli.ok('note', 'add', 'The hook is too slow', '--asset', version, '--by', 'user')[
    'note'
  ] as string;
  return { version, check, note };
}

describe('mycs end and mycs wrap', SLOW, () => {
  it('writes the wrap files at end and proposes a lesson per finding', () => {
    const { check, note } = runWithFindings();

    expect(cli.ok('end')).toMatchObject({
      type: 'run.end',
      wrap: { md: 'wrap/r1.md', json: 'wrap/r1.json' },
      proposed_lessons: 2,
    });

    const report = JSON.parse(readFileSync(join(project, 'wrap', 'r1.json'), 'utf8'));
    expect(report).toMatchObject({
      run: 'r1',
      title: 'Talk clips',
      workflow: 'clips',
      size: 'quick',
      state: 'ended',
      checks: { pass: 1, fail: 0, not_run: 0, fixed: 1 },
      review: { notes: 1, versions: { 'clip-1': 1 } },
      lessons: {
        recorded: [],
        proposed: [
          { from: { kind: 'note', note }, about: 'review note: The hook is too slow' },
          {
            from: { kind: 'check', check },
            about: 'reviewer finding, fixed later: reviewer: Captions cover the face at 0:12',
          },
        ],
      },
    });
    const markdown = readFileSync(join(project, 'wrap', 'r1.md'), 'utf8');
    expect(markdown).toContain('# Wrap: Talk clips');
    expect(markdown).toContain('- review note: The hook is too slow');
  });

  it('prints the report of an open run without writing a file', () => {
    runWithFindings();

    const out = cli.ok('wrap', '--json');

    expect(out).toMatchObject({ report: { run: 'r1', state: 'open', ended_at: null } });
    expect(out['files']).toBeUndefined();
    expect(existsSync(join(project, 'wrap'))).toBe(false);
  });
});

describe('mycs learn add', SLOW, () => {
  it('writes a lesson from a review note to the project layer and records it in the run', () => {
    const { note } = runWithFindings();

    const out = cli.ok('learn', 'add', LESSON, '--from-note', note);

    expect(out).toMatchObject({
      run: 'r1',
      lesson: expect.stringMatching(/^ls_[0-9a-f]{8}$/),
      note: 'gotchas/clips',
      layer: 'project',
      result: 'added',
      runs: [expect.stringMatching(/\/r1$/)],
      event: expect.stringMatching(/^ev_/),
    });
    const file = join(project, '.my-creative-studio', 'craft', 'gotchas', 'clips.md');
    expect(readFileSync(file, 'utf8')).toContain(`- ${LESSON} _(${out['lesson'] as string}`);
    expect(readEvents(project).at(-1)).toMatchObject({
      id: out['event'],
      by: 'agent',
      type: 'lesson.add',
      data: { layer: 'project', note: 'gotchas/clips', from: { kind: 'note', note } },
    });
  });

  it('keeps one item when the same lesson comes again', () => {
    runWithFindings();
    const first = cli.ok('learn', 'add', LESSON);

    const again = cli.ok('learn', 'add', `${LESSON}.`);

    expect(again).toMatchObject({ lesson: first['lesson'], result: 'unchanged' });
    expect(readEvents(project).filter((event) => event.type === 'lesson.add')).toHaveLength(1);
  });

  it('refuses a lesson for the studio home that the agent writes, and writes it with --by user', () => {
    runWithFindings();

    const refused = cli.json('learn', 'add', LESSON, '--layer', 'home');
    const relayed = cli.ok('learn', 'add', LESSON, '--layer', 'home', '--by', 'user');

    expect(refused).toMatchObject({ status: 3, json: { refused: true, code: 'needs_user' } });
    expect(relayed).toMatchObject({ layer: 'home', result: 'added' });
    expect(existsSync(join(home, 'craft', 'gotchas', 'clips.md'))).toBe(true);
  });

  it('refuses a taste note outside the studio home, an unknown note, a key and a short text', () => {
    runWithFindings();

    expect(cli.json('learn', 'add', LESSON, '--note', 'taste/captions')).toMatchObject({
      status: 3,
      json: { code: 'wrong_layer' },
    });
    expect(cli.json('learn', 'add', LESSON, '--note', 'recipes/clips')).toMatchObject({
      status: 3,
      json: { code: 'unknown_note' },
    });
    // A made-up key, joined at run time so secret scanners do not read it as a key.
    const key = ['sk', 'madeupkeyvalue', 'forthistest'].join('-');
    expect(cli.json('learn', 'add', `Call the model with the key ${key}`)).toMatchObject({
      status: 3,
      json: { code: 'secret_in_lesson' },
    });
    expect(cli.json('learn', 'add', 'Too short')).toMatchObject({
      status: 3,
      json: { code: 'lesson_text' },
    });
    expect(readEvents(project).filter((event) => event.type === 'lesson.add')).toHaveLength(0);
  });

  it('refuses a source that is not in the run, with exit 1', () => {
    runWithFindings();

    const out = cli.json('learn', 'add', LESSON, '--from-check', 'ck_01JD0000000000000000000000');

    expect(out.status).toBe(1);
    expect(JSON.parse(out.stderr)).toMatchObject({
      error: expect.stringContaining('ck_01JD0000000000000000000000'),
    });
  });

  it('marks the proposal as learned in the wrap of an ended run', () => {
    const { check } = runWithFindings();
    cli.ok('end');

    cli.ok('learn', 'add', LESSON, '--from-check', check);

    const report = JSON.parse(readFileSync(join(project, 'wrap', 'r1.json'), 'utf8'));
    expect(report.lessons.recorded).toMatchObject([
      { text: LESSON, note: 'gotchas/clips', layer: 'project', promoted: false },
    ]);
    expect(report.lessons.proposed).toMatchObject([{ from: { kind: 'note' } }]);
  });
});

describe('mycs learn promote', SLOW, () => {
  it('refuses the agent, then moves the lesson to the studio home for the user', () => {
    runWithFindings();
    const lesson = cli.ok('learn', 'add', LESSON)['lesson'] as string;

    const refused = cli.json('learn', 'promote', lesson);
    const moved = cli.ok('learn', 'promote', lesson, '--by', 'user');

    expect(refused).toMatchObject({ status: 3, json: { code: 'needs_user' } });
    expect(moved).toMatchObject({
      lesson,
      note: 'gotchas/clips',
      layer: 'home',
      shipped: { candidate: false, why: ['learned in 1 run, needs 2 or more'] },
    });
    expect(readEvents(project).at(-1)).toMatchObject({
      id: moved['event'],
      by: 'user',
      type: 'lesson.promote',
      data: { lesson, to: 'home' },
    });
    expect(existsSync(join(project, '.my-creative-studio', 'craft', 'gotchas', 'clips.md'))).toBe(
      false,
    );
    expect(cli.ok('learn', 'list', '--json')).toMatchObject({
      lessons: [{ lesson, layer: 'home', text: LESSON, shipped_candidate: false }],
    });
  });

  it('shows a home lesson under the shipped note in craft show', () => {
    runWithFindings();
    cli.ok('learn', 'add', LESSON, '--note', 'stages/w7-wrap', '--layer', 'home', '--by', 'user');

    const shown = cli.text('craft', 'show', 'stages/w7-wrap');

    expect(shown.status).toBe(0);
    expect(shown.stdout).toContain('From your studio home');
    expect(shown.stdout).toContain(LESSON);
  });
});
