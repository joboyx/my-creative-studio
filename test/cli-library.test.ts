import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readAssets } from '../src/core/index.js';
import { cliRunner } from './cli/bundle.js';
import { SLOW } from './slow.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

/*
 * The library through the built CLI: every project that `mycs init` made is in the studio home's
 * list, `mycs library list` filters their runs, and `mycs library reuse` brings a file of an
 * earlier run into the current run with its rights record.
 */

let root: string;
let home: string;
let earlier: string;
let current: string;

beforeEach(() => {
  root = makeTempDir('mycs-library-');
  home = makeTempDir('mycs-home-');
  earlier = join(root, 'launch-cut');
  current = join(root, 'spring-promo');
  mkdirSync(earlier);
  mkdirSync(current);
});

afterEach(() => {
  removeTempDir(root);
  removeTempDir(home);
});

const cli = cliRunner({ project: () => current, home: () => home });

/**
 * Starts a quick Autopilot run in a project and keeps one version of clip-1 from a text source.
 * Returns the asset id of the version.
 */
function runIn(dir: string, title: string, workflow: string): string {
  cli.at(dir, 'init');
  cli.at(
    dir,
    ...['run', 'start', '--title', title, '--size', 'quick', '--workflow', workflow],
    ...['--budget', '0', '--gates', 'autopilot', '--by', 'user'],
  );
  writeFileSync(join(dir, 'sources', 'talk.txt'), `${title}: a public-domain talk, as text.`);
  const added = cli.at(
    dir,
    ...['asset', 'add', 'sources/talk.txt', '--licence', 'CC-BY-4.0'],
    ...['--source', 'https://example.org/talk'],
  );
  const asset = (JSON.parse(added.stdout) as { asset_id: string }).asset_id;
  cli.at(dir, 'version', 'add', 'clip-1', '--asset', asset);
  return asset;
}

describe('mycs library list', SLOW, () => {
  it('lists the runs of every project init made, newest first', () => {
    runIn(earlier, 'Launch cut', 'clips');
    expect(cli.at(earlier, 'end').status).toBe(0);
    runIn(current, 'Spring promo', 'still-image');

    const out = cli.ok('library', 'list', '--json');

    expect(out).toMatchObject({
      runs: [
        {
          project: { name: 'spring-promo' },
          run: 'r1',
          title: 'Spring promo',
          workflow: 'still-image',
          state: 'active',
          ai_made: false,
          delivered: 0,
          assets: [{ role: 'version', label: 'clip-1', rights: { licence: 'CC-BY-4.0' } }],
        },
        {
          project: { name: 'launch-cut' },
          title: 'Launch cut',
          workflow: 'clips',
          state: 'ended',
          ended_at: expect.any(String),
        },
      ],
      missing: [],
    });
    expect((out['projects'] as unknown[]).length).toBe(2);
  });

  it('filters by words, workflow, state, day and AI-made', () => {
    runIn(earlier, 'Launch cut', 'clips');
    cli.at(earlier, 'end');
    runIn(current, 'Spring promo', 'still-image');
    const titles = (...filter: string[]) =>
      (cli.ok('library', 'list', '--json', ...filter)['runs'] as { title: string }[]).map(
        (entry) => entry.title,
      );

    expect(titles('--search', 'LAUNCH')).toEqual(['Launch cut']);
    expect(titles('--search', 'clip-1 spring')).toEqual(['Spring promo']);
    expect(titles('--workflow', 'clips')).toEqual(['Launch cut']);
    expect(titles('--state', 'active')).toEqual(['Spring promo']);
    expect(titles('--since', '2999-01-01')).toEqual([]);
    expect(titles('--until', '2999-01-01')).toEqual(['Spring promo', 'Launch cut']);
    expect(titles('--ai-made', 'yes')).toEqual([]);
    expect(titles('--ai-made', 'no')).toEqual(['Spring promo', 'Launch cut']);
  });

  it('refuses a day that is not YYYY-MM-DD', () => {
    const out = cli.json('library', 'list', '--since', '1 Dec');

    expect(out.status).toBe(1);
    expect(JSON.parse(out.stderr)).toMatchObject({ error: '"1 Dec" is not a day' });
  });

  it('names a known project folder that is gone', () => {
    runIn(earlier, 'Launch cut', 'clips');
    removeTempDir(earlier);
    runIn(current, 'Spring promo', 'still-image');

    expect(cli.ok('library', 'list', '--json')).toMatchObject({
      runs: [{ title: 'Spring promo' }],
      missing: [earlier],
    });
  });
});

describe('mycs library add', SLOW, () => {
  it('adds a project made before the list existed, once', () => {
    runIn(earlier, 'Launch cut', 'clips');
    const projects = join(home, 'projects.json');
    writeFileSync(projects, JSON.stringify({ projects: [] }));

    const first = cli.ok('library', 'add', earlier);
    const again = cli.ok('library', 'add', earlier);

    expect(first).toEqual({ project: earlier, added: true });
    expect(again).toEqual({ project: earlier, added: false });
    expect(JSON.parse(readFileSync(projects, 'utf8'))).toMatchObject({
      projects: [{ dir: earlier }],
    });
  });

  it('refuses a folder that is not a studio project', () => {
    const out = cli.json('library', 'add', root);

    expect(out.status).toBe(1);
    expect(JSON.parse(out.stderr)).toMatchObject({
      error: `${root} is not a studio project (no .my-creative-studio folder)`,
    });
  });
});

describe('mycs library reuse', SLOW, () => {
  it('copies a file of another project into the current run with its rights record', () => {
    const original = runIn(earlier, 'Launch cut', 'clips');
    cli.at(earlier, 'end');
    runIn(current, 'Spring promo', 'still-image');

    const out = cli.ok('library', 'reuse', original, '--from', earlier);

    expect(out).toMatchObject({
      asset_id: expect.stringMatching(/^as_/),
      path: expect.stringMatching(/^assets\/library\//),
      type: 'text',
      cost_usd: 0,
      parents: [],
      rights: {
        licence: 'CC-BY-4.0',
        source: 'https://example.org/talk',
        ai_made: false,
      },
    });
    const record = readAssets(current).find((entry) => entry.id === out['asset_id']);
    expect(record).toMatchObject({
      made: {
        tool: 'library.reuse',
        settings: { from_project: basename(earlier), from_asset: original, reused_by: 'agent' },
      },
    });
    expect(readFileSync(join(current, out['path'] as string), 'utf8')).toBe(
      'Launch cut: a public-domain talk, as text.',
    );
  });

  it('refuses a run that has ended', () => {
    const original = runIn(current, 'Spring promo', 'still-image');
    cli.ok('end');

    expect(cli.json('library', 'reuse', original)).toMatchObject({
      status: 3,
      json: { refused: true, code: 'run_closed' },
    });
  });

  it('refuses a file that changed after its record was written, with exit 1', () => {
    const original = runIn(earlier, 'Launch cut', 'clips');
    runIn(current, 'Spring promo', 'still-image');
    const path = readAssets(earlier).find((entry) => entry.id === original)?.path ?? '';
    writeFileSync(join(earlier, path), 'Changed later.');

    const out = cli.json('library', 'reuse', original, '--from', earlier);

    expect(out.status).toBe(1);
    expect(JSON.parse(out.stderr)).toMatchObject({
      error: `the file of ${original} changed after its record was written: ${path}`,
    });
  });
});
