import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readEvents } from '../src/core/index.js';
import { cliRunner } from './cli/bundle.js';
import { SLOW } from './slow.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

/*
 * Review notes through the built CLI: the user's note relayed with --by user, the agent's answer,
 * the version that addresses it, and every refusal with its unblock step.
 */

let project: string;
let home: string;

beforeEach(() => {
  project = makeTempDir('mycs-notes-');
  home = makeTempDir('mycs-home-');
});

afterEach(() => {
  removeTempDir(project);
  removeTempDir(home);
});

const cli = cliRunner({ project: () => project, home: () => home });

/**
 * Brings in a text file as a source and records it as the next version of clip-1; returns its
 * asset id.
 */
function version(name: string): string {
  writeFileSync(join(project, 'sources', name), `A cut of the talk: ${name}`);
  const asset = cli.ok('asset', 'add', `sources/${name}`, '--licence', 'own', '--source', 'test')[
    'asset_id'
  ] as string;
  cli.ok('version', 'add', 'clip-1', '--asset', asset);
  return asset;
}

/**
 * A standard run with clip-1 v1 reviewed and the final gate waiting for the user; returns the
 * asset id of v1.
 */
function atFinalGate(): string {
  cli.ok('init');
  cli.ok(
    ...['run', 'start', '--title', 'Talk clips', '--size', 'standard'],
    ...['--budget', '0', '--by', 'user'],
  );
  const v1 = version('v1.txt');
  cli.ok(
    ...['check', 'record', '--asset', v1, '--kind', 'reviewed', '--name', 'reviewer'],
    ...['--verdict', 'pass'],
  );
  expect(cli.ok('gate', 'open', 'final', '--title', 'Ship clip-1?')).toMatchObject({
    waiting: true,
  });
  return v1;
}

function pin(asset: string, ...extra: string[]) {
  return cli.json('note', 'add', 'The caption covers the face', '--asset', asset, ...extra);
}

describe('mycs note add', SLOW, () => {
  it('pins the user note to a time range and region while the final gate waits', () => {
    const v1 = atFinalGate();

    const out = cli.ok(
      ...['note', 'add', 'The caption covers the face', '--asset', v1],
      ...['--at', '2.5', '--to', '4', '--region', '0.1,0.6,0.8,0.3', '--by', 'user'],
    );

    expect(out).toMatchObject({ type: 'note.add', note: expect.stringMatching(/^nt_/) });
    expect(readEvents(project).at(-1)).toMatchObject({
      by: 'user',
      type: 'note.add',
      data: {
        note: out['note'],
        asset: v1,
        at_s: 2.5,
        end_s: 4,
        region: { x: 0.1, y: 0.6, w: 0.8, h: 0.3 },
        text: 'The caption covers the face',
      },
    });
  });

  it('refuses a note from the agent with needs_user and writes nothing', () => {
    const v1 = atFinalGate();
    const before = readEvents(project).length;

    const result = pin(v1, '--at', '1', '--by', 'agent');

    expect(result.status).toBe(3);
    expect(result.json).toMatchObject({ refused: true, code: 'needs_user' });
    expect(result.json?.['message']).toContain('--by user');
    expect(readEvents(project)).toHaveLength(before);
  });

  it('refuses an asset the run does not have, and a range that ends before it starts', () => {
    const v1 = atFinalGate();

    const missing = pin('as_nothere', '--by', 'user');
    const backwards = pin(v1, '--at', '4', '--to', '2', '--by', 'user');

    expect(missing).toMatchObject({ status: 3, json: { code: 'asset_not_found' } });
    expect(missing.json?.['message']).toContain('mycs status');
    expect(backwards).toMatchObject({ status: 3, json: { code: 'note_pin_invalid' } });
    expect(backwards.json?.['message']).toContain(
      'the end of a time range must come after its start',
    );
  });

  it('rejects a region that is not four fractions with exit 1 and a hint', () => {
    const v1 = atFinalGate();

    const result = pin(v1, '--region', '0.1,0.6,1.8', '--by', 'user');

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr)).toMatchObject({
      error: expect.stringContaining('x,y,w,h'),
      hint: 'run mycs note add --help for the usage',
    });
  });
});

describe('a review round at the final gate', SLOW, () => {
  it('reads the notes, makes v2, answers each note with the version that addresses it', () => {
    const v1 = atFinalGate();
    const note = cli.ok(
      ...['note', 'add', 'Start on the claim', '--asset', v1, '--at', '0', '--by', 'user'],
    )['note'] as string;
    cli.ok('gate', 'resolve', 'final', 'notes', '--note', '1 pinned note', '--by', 'user');

    const open = cli.ok('note', 'list', '--open', '--json');
    expect(open).toEqual({
      run: 'r1',
      round: 2,
      notes: [
        {
          note,
          asset: v1,
          deliverable: 'clip-1',
          version: 1,
          at_s: 0,
          end_s: null,
          region: null,
          text: 'Start on the claim',
          by: 'user',
          round: 1,
          open: true,
          addressed_in: null,
          answers: [],
        },
      ],
    });

    version('v2.txt');
    const reply = cli.ok(
      'note',
      'reply',
      note,
      'Cut 3 s later, on the claim',
      '--addressed-in',
      '2',
    );

    expect(reply).toMatchObject({ type: 'note.answer', note, addressed_in: 2 });
    expect(cli.ok('note', 'list', '--open', '--json')['notes']).toEqual([]);
    expect(cli.ok('note', 'list', '--json')['notes']).toMatchObject([
      { note, open: false, addressed_in: 2, answers: [{ by: 'agent', addressed_in: 2 }] },
    ]);
    expect(cli.text('note', 'list').stdout).toBe(
      `${note} · round 1 · clip-1 v1 · 0 s · addressed in v2: Start on the claim\n` +
        '  agent: Cut 3 s later, on the claim',
    );
  });

  it('refuses an answer to a note that does not exist, naming the list command', () => {
    atFinalGate();

    const result = cli.json('note', 'reply', 'nt_missing', 'Done');

    expect(result).toMatchObject({ status: 3, json: { code: 'note_not_found' } });
    expect(result.json?.['message']).toContain('mycs note list');
  });

  it('refuses a version that does not exist yet, naming how to make it', () => {
    const v1 = atFinalGate();
    const note = cli.ok(...['note', 'add', 'Too long', '--asset', v1, '--by', 'user'])[
      'note'
    ] as string;

    const result = cli.json('note', 'reply', note, 'Trimmed', '--addressed-in', '2');

    expect(result).toMatchObject({ status: 3, json: { code: 'version_not_found' } });
    expect(result.json?.['message']).toBe(
      'clip-1 has no v2 after v1, the version note ' +
        `${note} is pinned to; make the next version first (captions.burn, or mycs version add clip-1 --asset <asset_id>), then reply with --addressed-in <its number>.`,
    );
  });

  it('answers a note while the final gate still waits', () => {
    const v1 = atFinalGate();
    const note = cli.ok(...['note', 'add', 'Too long', '--asset', v1, '--by', 'user'])[
      'note'
    ] as string;

    expect(cli.ok('note', 'reply', note, 'I will trim it in v2')).toMatchObject({
      type: 'note.answer',
    });
  });
});
