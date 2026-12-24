import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listeningTo } from '../src/core/listeners.js';
import { appendEvent, readEvents } from '../src/core/index.js';
import { WITH_BUDGET, approveFinal, cliRunner } from './cli/bundle.js';
import { SLOW } from './slow.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

/*
 * The life of a job after its end, through the built CLI: a note of the user opens it again, a wait
 * in the background gives the note to the agent, and the job ends again.
 */

let project: string;
let home: string;

beforeEach(() => {
  project = makeTempDir('mycs-reopen-');
  home = makeTempDir('mycs-home-');
});
afterEach(() => {
  removeTempDir(project);
  removeTempDir(home);
});

const cli = cliRunner({ project: () => project, home: () => home });
const types = () => readEvents(project).map((event) => event.type);

function version(name: string): string {
  writeFileSync(join(project, 'sources', name), `A cut of the talk: ${name}`);
  const added = cli.ok('asset', 'add', `sources/${name}`, '--licence', 'own', '--source', 'test');
  cli.ok('version', 'add', 'clip-1', '--asset', String(added['asset_id']));
  return String(added['asset_id']);
}

function start(...budget: readonly string[]): string {
  cli.ok('init');
  cli.ok('run', 'start', '--title', 'Talk clips', '--size', 'quick', ...budget);
  return version('v1.txt');
}

const pin = (asset: string, text: string, ...more: string[]) =>
  String(cli.ok('note', 'add', text, '--asset', asset, '--by', 'user', ...more)['note']);

/*
 * Moves the notes of the log into the past, so a wait does not sit out the quiet time.
 */
function agedNotes(): void {
  const file = join(project, '.my-creative-studio', 'events.jsonl');
  const lines = readFileSync(file, 'utf8').trimEnd().split('\n');
  const aged = lines.map((line) => {
    const event = JSON.parse(line) as { type: string; at: string };
    if (event.type !== 'note.add') return line;
    return JSON.stringify({
      ...event,
      at: new Date(Date.parse(event.at) - 60_000).toISOString(),
    });
  });
  writeFileSync(file, `${aged.join('\n')}\n`);
}

const untilListening = () =>
  expect.poll(() => listeningTo(project, 'r1').listening, { timeout: 20_000 }).toBe(true);

describe('a note on an ended job', SLOW, () => {
  it('reaches the waiting agent, which makes the next version and ends the job again', async () => {
    const v1 = start();
    cli.ok('end');
    const first = readFileSync(join(project, 'wrap', 'r1.md'), 'utf8');
    const wait = cli.start('wait', '--timeout', '86400');
    await untilListening();

    const note = pin(v1, 'Cut the cough', '--at', '3.5');
    const second = pin(v1, 'And start later');

    // Both notes come back together, once the user has been quiet.
    expect(await wait).toMatchObject({
      status: 0,
      json: {
        status: 'notes',
        notes: [
          { note, asset: v1, deliverable: 'clip-1', version: 1, at_s: 3.5, text: 'Cut the cough' },
          { note: second, asset: v1, deliverable: 'clip-1', version: 1, text: 'And start later' },
        ],
      },
    });
    expect(listeningTo(project, 'r1')).toEqual({ listening: false, handed: [note, second] });
    expect(types().filter((type) => type === 'run.reopen')).toHaveLength(1);

    // The run goes on, and a step of the agent names what waits for an answer.
    expect(cli.ok('stage', 'W5')).toMatchObject({ open_notes: [{ note }, { note: second }] });
    version('v2.txt');
    for (const id of [note, second]) {
      cli.ok('note', 'reply', id, 'Done.', '--addressed-in', '2');
    }
    expect(cli.ok('stage', 'W6')).not.toHaveProperty('open_notes');
    expect(cli.ok('end')).toMatchObject({ type: 'run.end' });
    const again = readFileSync(join(project, 'wrap', 'r1.md'), 'utf8');
    expect(again).not.toBe(first);
    expect(again).toContain('Cut the cough');
  });

  it('gives a note that came while nobody waited, and says "ended" with none', () => {
    const v1 = start();
    cli.ok('end');
    expect(cli.ok('wait', '--timeout', '1')).toEqual({ status: 'ended', run: 'r1' });

    const note = pin(v1, 'Cut the cough');

    // The note opened the run again, so the wait returns at once, with the notes as its result.
    expect(cli.ok('wait', '--timeout', '1')).toMatchObject({
      status: 'notes',
      run: 'r1',
      notes: [{ note }],
    });
    expect(listeningTo(project, 'r1').handed).toEqual([note]);
  });

  it('gives the notes, not an old answer at a gate, to an agent that joins later', () => {
    const v1 = start();
    // On a free job the gate passes by itself, before and after the note.
    cli.ok('gate', 'open', 'final', '--title', 'Ship clip-1?');
    cli.ok('end');
    const note = pin(v1, 'Cut the cough');

    const joined = cli.ok('wait', '--timeout', '1');
    cli.ok('gate', 'open', 'final', '--title', 'Ship clip-1 now?');
    const later = cli.ok('wait', '--timeout', '1');

    for (const result of [joined, later]) {
      expect(result).toMatchObject({ status: 'notes', run: 'r1', notes: [{ note }] });
      expect(result).not.toHaveProperty('gate');
    }
    // With every note answered there is nothing to hand over.
    cli.ok('note', 'reply', note, 'It stays: the cough is part of the joke.');
    expect(cli.ok('wait', '--timeout', '1')).toMatchObject({ status: 'resolved', gate: 'final' });
  });

  it('gives the answer of the user first when it came after the notes', () => {
    const v1 = start(...WITH_BUDGET);
    approveFinal(cli);
    cli.ok('end');
    const first = pin(v1, 'Cut the cough');
    // The approval is from before the note.
    expect(cli.ok('wait', '--timeout', '1')).toMatchObject({ status: 'notes' });

    cli.ok('gate', 'open', 'final', '--title', 'Better?');
    const second = pin(v1, 'Still there');
    cli.ok('gate', 'resolve', 'final', 'notes', '--by', 'user');

    expect(cli.ok('wait', '--timeout', '1')).toMatchObject({
      status: 'resolved',
      gate: 'final',
      answer: 'notes',
      open_notes: [{ note: first }, { note: second }],
    });
  });

  it('names its run, so the agent does not act on a newer one', () => {
    const v1 = start();
    cli.ok('end');
    cli.ok('run', 'start', '--title', 'Another talk', '--size', 'quick');
    const note = pin(v1, 'Cut the cough', '--run', 'r1');

    const { run } = cli.ok('wait', '--run', 'r1', '--timeout', '1');

    expect(run).toBe('r1');
    // The newest run is another job, which has no such note.
    expect(cli.json('note', 'reply', note, 'Done.')).toMatchObject({
      status: 3,
      json: { code: 'note_not_found' },
    });
    cli.ok('note', 'reply', note, 'Done.', '--run', String(run));
  });

  it('gives the notes that an ended run already had when the wait began', () => {
    const v1 = start();
    const note = pin(v1, 'Cut the cough');
    expect(cli.ok('end')).toMatchObject({ type: 'run.end', open_notes: [{ note }] });
    agedNotes();

    expect(cli.ok('wait', '--timeout', '20')).toMatchObject({
      status: 'notes',
      notes: [{ note }],
    });

    // The note opened the run, so the agent can act on it.
    expect(types().filter((type) => type === 'run.reopen')).toHaveLength(1);
    cli.ok('stage', 'W5');
    version('v2.txt');
    cli.ok('note', 'reply', note, 'Done.', '--addressed-in', '2');
    expect(cli.ok('end')).not.toHaveProperty('open_notes');
    expect(cli.ok('wait', '--timeout', '1')).toEqual({ status: 'ended', run: 'r1' });
    expect(types().filter((type) => type === 'run.reopen')).toHaveLength(1);
  });

  it('gives such notes at the timeout too, on the run they opened', () => {
    const note = pin(start(), 'Cut the cough');
    cli.ok('end');

    expect(cli.ok('wait', '--timeout', '1')).toMatchObject({ status: 'notes', notes: [{ note }] });
    expect(cli.ok('status', '--json')).toMatchObject({ ended: false });
  });

  it('is saved on a stopped job, which stays stopped', () => {
    const v1 = start();
    cli.ok('stop', '--by', 'user', '--reason', 'Not needed');

    pin(v1, 'Cut the cough');

    expect(types()).not.toContain('run.reopen');
    expect(cli.ok('wait', '--timeout', '1')).toMatchObject({ status: 'stopped' });
    expect(cli.ok('status', '--json')).toMatchObject({ stopped: true });
  });

  it('asks again before a paid job ships the new version', () => {
    const v1 = start(...WITH_BUDGET);
    cli.ok('gate', 'open', 'final', '--title', 'Ship clip-1?');
    cli.ok('gate', 'resolve', 'final', 'approve', '--by', 'user');
    cli.ok('end');

    const note = pin(v1, 'Cut the cough');
    const v2 = version('v2.txt');
    cli.ok('note', 'reply', note, 'Done.', '--addressed-in', '2');

    expect(cli.json('end')).toMatchObject({ status: 3, json: { code: 'final_stale' } });
    expect(
      cli.json(
        ...['run', 'deliver.file', '--source', v2, '--kind', 'subtitles'],
        ...['--deliverable', 'clip-1'],
      ),
    ).toMatchObject({ status: 3, json: { code: 'final_stale' } });
    cli.ok('gate', 'open', 'final', '--title', 'Ship clip-1 v2?');
    cli.ok('gate', 'resolve', 'final', 'approve', '--by', 'user');
    expect(cli.ok('end')).toMatchObject({ type: 'run.end' });
  });

  it('asks before the first paid call when a free job got a budget after its end', () => {
    const reserve = () =>
      cli.json('spend', 'reserve', '--provider', 'fal', '--model', 'video-1', '--usd', '1');
    cli.ok('init');
    cli.ok('run', 'start', '--title', 'Harbour promo', '--size', 'standard');
    const v1 = version('v1.txt');
    cli.ok(
      ...['check', 'record', '--asset', v1, '--kind', 'reviewed', '--name', 'reviewer'],
      ...['--verdict', 'pass'],
    );
    for (const gate of ['concept-and-budget', 'storyboard']) {
      cli.ok('gate', 'open', gate, '--title', 'Go on?');
    }
    cli.ok('end');
    cli.ok('budget', 'set', '5', '--by', 'user');
    approveFinal(cli);
    cli.ok('end');

    pin(v1, 'Add a drone shot');

    expect(reserve()).toMatchObject({ status: 3, json: { code: 'concept_gate_not_passed' } });
  });

  it('has no way in for the agent: a reopen it writes to the log counts for nothing', () => {
    start();
    cli.ok('end');
    appendEvent(project, { run: 'r1', by: 'agent', type: 'run.reopen', data: { note: 'nt_1' } });

    expect(cli.ok('status', '--json')).toMatchObject({ ended: true });
  });
});

describe('mycs wait on a job that goes on', SLOW, () => {
  it('returns at once with the open notes, and waits at a gate as before', () => {
    const v1 = start(...WITH_BUDGET);
    expect(cli.ok('wait', '--timeout', '1')).not.toHaveProperty('open_notes');
    const note = pin(v1, 'Cut the cough');

    expect(cli.ok('wait', '--timeout', '1')).toMatchObject({
      status: 'idle',
      open_notes: [{ note, text: 'Cut the cough' }],
    });
    cli.ok('gate', 'open', 'final', '--title', 'Ship clip-1?');
    expect(cli.ok('wait', '--timeout', '1')).toMatchObject({ status: 'waiting', gate: 'final' });
  });
});
