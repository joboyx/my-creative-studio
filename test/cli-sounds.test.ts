import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readAssets } from '../src/core/index.js';
import { FAKE_TOOL_BUNDLE, cliRunner } from './cli/bundle.js';
import { SLOW } from './slow.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

/*
 * source.search and source.get for sound effects, memes and music: the real finder
 * (python/sounds.py) reads the small catalogues of a fake server in this process.
 */

const hasUv = spawnSync('uv', ['--version'], { stdio: 'ignore' }).status === 0;

let project: string;
let home: string;
let media: string;
let server: Server;
let base: string;

/*
 * The catalogues by path: one meme sound with unverified rights, one CC0 whoosh, one green
 * screen meme and one CC BY track.
 */
function catalogue(path: string): unknown {
  const dank = `${base}/sounds/dank`;
  return {
    '/sounds/dank/api/v1/sounds.json': {
      sounds: [
        {
          slug: 'crickets',
          title: 'Awkward Crickets',
          about: 'Crickets after a joke falls flat',
          views: 300000,
          lang: 'none',
          category: 'memes',
          page: `${dank}/crickets`,
        },
      ],
    },
    '/sounds/dank/api/v1/reaction': { sounds: [] },
    '/sounds/green/greenscreen-manifest.json': [
      {
        id: 'gs/cat.mp4',
        type: 'video',
        category: 'gs-global-memes',
        name: 'awkward cat',
        url: '/cat.mp4',
        dur: 1,
        license: 'Green Screen Template',
        chroma: '0x00be05',
        tags: ['awkward'],
      },
      {
        id: 'gs/confetti.mp4',
        type: 'video',
        category: 'gs-global-memes',
        name: 'confetti burst',
        url: '/confetti.mp4',
        dur: 1,
        license: 'Pixabay Free License',
        cc0: true,
        chroma: '0x00be05',
        tags: ['confetti'],
      },
    ],
    '/sounds/pack/manifest.json': [
      {
        id: 'kit/whoosh.wav',
        type: 'audio',
        packId: 'kit',
        category: 'whooshes',
        name: 'whoosh fast',
        url: '/whoosh.wav',
        dur: 1,
        license: 'CC0 Public Domain',
        cc0: true,
        tags: ['whoosh'],
      },
    ],
    '/sounds/mint_files': [],
    '/sounds/inco/pieces.json': [
      {
        title: 'Test Bounce',
        filename: 'Test Bounce.mp3',
        length: '00:00:01',
        instruments: 'Bass',
        bpm: '87',
        description: 'Sneaking about.',
        feel: 'Bouncy, Humorous',
        isrc: 'XX1',
      },
    ],
  }[path];
}

beforeAll(async () => {
  server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? '/', base);
    const body = catalogue(pathname);
    if (body !== undefined) {
      response.end(JSON.stringify(body));
    } else if (pathname === '/sounds/mint/catalog.csv') {
      response.end('id,title,description,category,tags,duration_s,page_url\n');
    } else if (/whoosh\.wav$|\/download$|\.mp3$|confetti\.mp4$/.test(pathname)) {
      response.writeHead(200, { 'Content-Type': 'audio/wav' });
      response.end(readFileSync(media));
    } else {
      response.writeHead(404);
      response.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  });
});

beforeEach(() => {
  project = makeTempDir('mycs-sounds-');
  home = makeTempDir('mycs-home-');
  // 1 s of silence with a tone from 0.6 s to 0.7 s.
  media = join(home, 'hit.wav');
  execFileSync('ffmpeg', [
    ...['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1:sample_rate=16000'],
    ...['-af', "volume='if(between(t,0.6,0.7),1,0)':eval=frame", media],
  ]);
  cli.ok('init');
  cli.ok('run', 'start', '--title', 'Sound test', '--size', 'quick');
});

afterEach(() => {
  removeTempDir(project);
  removeTempDir(home);
});

const cli = cliRunner({
  project: () => project,
  home: () => home,
  bundle: FAKE_TOOL_BUNDLE,
  env: () => ({ MYCS_TEST_ARCHIVE_URL: base, MYCS_HW_VIDEO: '0' }),
});

interface Found {
  notes: string[];
  results: Record<string, unknown>[];
}

async function search(kind: string, query: string, ...more: string[]) {
  const args = ['run', 'source.search', '--kind', kind, '--query', query, ...more];
  const result = await cli.start(...args);
  expect(result.status, result.stderr).toBe(0);
  const file = join(project, result.json?.['path'] as string);
  return {
    asset: result.json?.['asset_id'] as string,
    found: JSON.parse(readFileSync(file, 'utf8')) as Found,
  };
}

function settingsOf(asset: unknown): Record<string, unknown> {
  return readAssets(project).find((record) => record.id === asset)?.made.settings ?? {};
}

/**
 * Mixes `sound` as an effect with a 3 s tone in place of a voice; returns the mix.
 */
function mixUnderVoice(sound: string): string {
  mkdirSync(join(project, 'sources'), { recursive: true });
  mkdirSync(join(project, 'work'), { recursive: true });
  execFileSync('ffmpeg', [
    ...['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=3:sample_rate=48000'],
    join(project, 'sources', 'voice.wav'),
  ]);
  const voice = cli.ok(
    ...['asset', 'add', 'sources/voice.wav', '--licence', 'own', '--source', 'lavfi'],
  )['asset_id'] as string;
  const tracks = [
    { asset: voice, role: 'voice', at: 0 },
    { asset: sound, role: 'sfx', at: 1 },
  ];
  writeFileSync(join(project, 'work', 'mix.json'), JSON.stringify({ tracks }));
  return cli.ok('run', 'audio.mix', '--spec', 'work/mix.json')['asset_id'] as string;
}

describe.skipIf(!hasUv)('source.search for sounds, memes and music (needs uv)', SLOW, () => {
  it('finds a cleared effect with its licence record', async () => {
    const { found } = await search('sfx', 'cut to the next room', '--job', 'transition');

    expect(found.results).toEqual([
      expect.objectContaining({
        archive: 'soupup-sfx',
        id: 'pack:kit/whoosh.wav',
        kind: 'sfx',
        licence: 'CC0-1.0',
        attribution: '"whoosh fast", via soupup.ai sound effects',
      }),
    ]);
  });

  it('leaves out unverified memes and says so, and shows them with --rights any', async () => {
    const moment = ['sfx', 'awkward silence, crickets'] as const;

    const cleared = await search(...moment);
    const any = await search(...moment, '--rights', 'any');

    expect(cleared.found.results).toEqual([]);
    expect(cleared.found.notes.join()).toContain('--rights any');
    expect(any.found.results).toEqual([
      expect.objectContaining({ id: 'dank:crickets', licence: 'unverified', plays: 300000 }),
    ]);
  });

  it("puts the user's own shelf first, with its advice", async () => {
    mkdirSync(join(home, 'sounds'));
    const item = {
      ref: 'dank:crickets',
      kind: 'sfx',
      name: 'Crickets',
      jobs: ['awkward'],
      use_when: 'nobody claps',
      avoid_when: 'the crowd reacts',
      fresh: 'evergreen',
      regions: ['*'],
    };
    writeFileSync(join(home, 'sounds', 'shelf.json'), JSON.stringify({ items: [item] }));

    const { found } = await search('sfx', 'he waits', '--job', 'awkward', '--rights', 'any');

    expect(found.results[0]).toMatchObject({ on_shelf: true, use_when: 'nobody claps' });
  });

  it('refuses a job that does not exist and names the choices', async () => {
    const args = ['--kind', 'sfx', '--query', 'he waits', '--job', 'nope'];
    const result = await cli.start('run', 'source.search', ...args);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('unknown job nope');
  });
});

describe.skipIf(!hasUv)('source.get for sounds, memes and music (needs uv)', SLOW, () => {
  it('measures the loudest hit of an effect', async () => {
    const { asset } = await search('sfx', 'cut to the next room', '--job', 'transition');

    const got = await cli.start('run', 'source.get', '--search', asset, '--pick', '1');

    expect(got.status, got.stderr).toBe(0);
    expect(got.json).toMatchObject({ type: 'audio' });
    expect(settingsOf(got.json?.['asset_id'])['hit_s']).toBeCloseTo(0.6, 0);
    expect(got.json).not.toHaveProperty('notices');
  });

  it('keeps the licence of a free meme clip and gives the filter that keys out its green', async () => {
    const { asset, found } = await search('meme', 'confetti');

    const got = await cli.start('run', 'source.get', '--search', asset, '--pick', '1');

    expect(found.results[0]).toMatchObject({ licence: 'Pixabay-Content-License' });
    expect(settingsOf(got.json?.['asset_id'])['key_filter']).toBe('chromakey=0x00be05:0.22:0.08');
  });

  it('gives the credit line of a CC BY track to the user', async () => {
    const { asset } = await search('music', 'he sneaks past', '--job', 'sneak');

    const got = await cli.start('run', 'source.get', '--search', asset, '--pick', '1');

    expect(got.json?.['notices']).toEqual([
      expect.stringContaining('"Test Bounce" Kevin MacLeod (incompetech.com)'),
    ]);
  });

  it('does not pass the licence of an unverified sound, and the rights log names it', async () => {
    const { asset } = await search('sfx', 'awkward silence, crickets', '--rights', 'any');

    const got = await cli.start('run', 'source.get', '--search', asset, '--pick', '1');
    const sound = got.json?.['asset_id'] as string;
    const mix = mixUnderVoice(sound);
    cli.ok('run', 'deliver.file', '--kind', 'audio', '--source', mix, '--deliverable', 'episode');
    const log = cli.ok('run', 'deliver.file', '--kind', 'rights', '--deliverable', 'rights-log');

    expect(got.json?.['checks']).toContainEqual(
      expect.objectContaining({ name: 'licence', verdict: 'not_run' }),
    );
    expect(got.json?.['notices']).toEqual([expect.stringContaining('nobody has verified')]);
    const text = readFileSync(join(project, log['path'] as string), 'utf8');
    expect(text).toContain('## Rights not verified');
    expect(text).toContain(`${base}/sounds/dank/crickets`);
  });
});
