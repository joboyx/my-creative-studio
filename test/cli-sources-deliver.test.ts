import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { delimiter, join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readAssets, readEvents } from '../src/core/index.js';
import { writeZip } from '../src/core/share/zip.js';
import { FAKE_TOOL_BUNDLE, WITH_BUDGET, approveFinal, cliRunner } from './cli/bundle.js';
import { ffprobe, makeSource } from './cli/media.js';
import { SLOW } from './slow.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

/*
 * source.search and source.get run against a fake archive server in this process (the test
 * bundle points every archive at MYCS_TEST_ARCHIVE_URL); deliver.file runs the real ffmpeg on
 * short media made here with lavfi.
 */

// The archive keys of the machine that runs the tests never reach the CLI.
delete process.env['PEXELS_API_KEY'];
delete process.env['PIXABAY_API_KEY'];

let project: string;
let home: string;
let media: string;
let server: Server;
let base: string;
const seen: { path: string; authorization?: string }[] = [];

/**
 * The fake archives: NASA (a search, a rendition list, an MP4 file), Wikimedia Commons (a CC BY
 * image) and Pexels (one video, only with the made-up key).
 */
function answer(request: IncomingMessage, response: ServerResponse): void {
  const url = new URL(request.url ?? '/', base);
  seen.push({
    path: url.pathname,
    ...(request.headers.authorization === undefined
      ? {}
      : { authorization: request.headers.authorization }),
  });
  const json = (body: unknown, status = 200) => {
    response.writeHead(status, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(body));
  };
  if (url.pathname === '/nasa/search') {
    json({
      collection: {
        items: [
          {
            href: `${base}/nasa/asset/launch-1/collection.json`,
            data: [
              {
                nasa_id: 'launch-1',
                title: 'Test launch',
                media_type: 'video',
                center: 'KSC',
                photographer: 'Test Photographer',
              },
            ],
            links: [{ href: `${base}/nasa/thumb.jpg`, rel: 'preview' }],
          },
        ],
      },
    });
  } else if (url.pathname === '/nasa/asset/launch-1/collection.json') {
    json([
      `${base}/nasa/files/launch-1~orig.mp4`,
      `${base}/nasa/files/launch-1~large.mp4`,
      `${base}/nasa/files/launch-1~thumb.jpg`,
    ]);
  } else if (url.pathname === '/nasa/files/launch-1~large.mp4') {
    const bytes = readFileSync(media);
    response.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': bytes.length });
    response.end(bytes);
  } else if (url.pathname === '/wikimedia/w/api.php') {
    // Commons has the one test image, so a video search finds nothing.
    if (url.searchParams.get('gsrsearch')?.includes('filetype:bitmap') !== true) return json({});
    json({
      query: {
        pages: {
          '7': {
            title: 'File:Test sky.png',
            imageinfo: [
              {
                url: `${base}/wikimedia/files/Test_sky.png`,
                descriptionurl: `${base}/wikimedia/wiki/File:Test_sky.png`,
                mediatype: 'BITMAP',
                width: 800,
                height: 600,
                extmetadata: {
                  LicenseShortName: { value: 'CC BY 4.0' },
                  LicenseUrl: { value: 'https://creativecommons.org/licenses/by/4.0' },
                  Artist: { value: '<a href="https://example.org/u">Example Author</a>' },
                },
              },
            ],
          },
        },
      },
    });
  } else if (url.pathname === '/pexels/videos/search') {
    if (request.headers.authorization !== 'test-pexels-key') return json({}, 401);
    json({
      videos: [
        {
          id: 42,
          url: 'https://www.pexels.com/video/42/',
          width: 1920,
          height: 1080,
          duration: 9,
          user: { name: 'Example Filmmaker' },
          video_files: [
            { link: `${base}/pexels/42-hd.mp4`, width: 1920, file_type: 'video/mp4' },
            { link: `${base}/pexels/42-4k.mp4`, width: 3840, file_type: 'video/mp4' },
          ],
        },
      ],
    });
  } else {
    response.writeHead(404);
    response.end();
  }
}

beforeAll(async () => {
  server = createServer(answer);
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
  project = makeTempDir('mycs-deliver-');
  home = makeTempDir('mycs-home-');
  seen.length = 0;
  extraEnv = {};
});

afterEach(() => {
  removeTempDir(project);
  removeTempDir(home);
});

const cli = cliRunner({
  project: () => project,
  home: () => home,
  bundle: FAKE_TOOL_BUNDLE,
  env: () => ({ MYCS_TEST_ARCHIVE_URL: base, MYCS_HW_VIDEO: '0', ...extraEnv }),
});

let extraEnv: NodeJS.ProcessEnv = {};

function startRun(): void {
  cli.ok('init');
  cli.ok('run', 'start', '--title', 'Archive cut', '--size', 'quick', ...WITH_BUDGET);
}

function verdicts(contract: Record<string, unknown>): Record<string, string> {
  const checks = contract['checks'] as { name: string; verdict: string }[];
  return Object.fromEntries(checks.map((check) => [check.name, check.verdict]));
}

function readProjectJson<T>(path: string): T {
  return JSON.parse(readFileSync(join(project, path), 'utf8')) as T;
}

/*
 * The MD5 of every media packet of a file, read by ffmpeg with no decode: equal for a stream copy,
 * whatever metadata boxes the container got.
 */
function packets(file: string): string {
  return execFileSync(
    'ffmpeg',
    ['-v', 'error', '-i', file, '-map', '0', '-c', 'copy', '-f', 'md5', '-'],
    {
      encoding: 'utf8',
    },
  ).trim();
}

function pattern(seconds = 3): string {
  return makeSource(
    project,
    'pattern.mp4',
    seconds,
    [`testsrc2=duration=${seconds}:size=640x360:rate=30`],
    '[0:v]null[v]',
  );
}

function add(path: string, type?: string): string {
  const args = ['asset', 'add', path, '--licence', 'public-domain', '--source', 'lavfi'];
  return cli.ok(...args, ...(type === undefined ? [] : ['--type', type]))['asset_id'] as string;
}

/**
 * Makes subtitles from a transcript with `subtitles.make` as a version of `cut-subtitles`;
 * returns their asset id.
 */
function makeSubtitles(transcript: string, ...extra: string[]): string {
  return cli.ok(
    ...['run', 'subtitles.make', '--source', transcript, ...extra],
    ...['--deliverable', 'cut-subtitles'],
  )['asset_id'] as string;
}

const TRANSCRIPT = {
  language: 'en',
  duration_s: 3,
  segments: [
    { start: 0.2, end: 1.4, text: 'Here is the test card.', words: [] },
    { start: 1.6, end: 2.9, text: 'It ends here.', words: [] },
  ],
};

describe('mycs run source.search', SLOW, () => {
  it('writes each result with its licence record, and skips a keyed archive with no key', async () => {
    startRun();

    const result = await cli.start('run', 'source.search', '--query', 'launch', '--archive', 'all');

    expect(result).toMatchObject({ status: 0 });
    const found = readProjectJson<Record<string, unknown>>(result.json?.['path'] as string);
    expect(found).toEqual({
      query: 'launch',
      kind: 'video',
      archives: ['nasa', 'wikimedia', 'pexels', 'pixabay'],
      skipped: [
        { archive: 'pexels', reason: 'no key: set PEXELS_API_KEY (or keys_command) to search it' },
        {
          archive: 'pixabay',
          reason: 'no key: set PIXABAY_API_KEY (or keys_command) to search it',
        },
      ],
      results: [
        {
          archive: 'nasa',
          id: 'launch-1',
          kind: 'video',
          title: 'Test launch',
          page_url: 'https://images.nasa.gov/details/launch-1',
          manifest_url: `${base}/nasa/asset/launch-1/collection.json`,
          preview_url: `${base}/nasa/thumb.jpg`,
          licence: 'NASA-media-guidelines',
          licence_url: 'https://www.nasa.gov/nasa-brand-center/images-and-media/',
          author: 'Test Photographer',
          attribution: '"Test launch", NASA/KSC/Test Photographer, NASA Image and Video Library',
        },
      ],
    });
  });

  it('searches Pexels with its key and keeps the largest MP4 up to 1920 wide', async () => {
    startRun();
    extraEnv = { PEXELS_API_KEY: 'test-pexels-key' };

    const result = await cli.start(
      ...['run', 'source.search', '--query', 'sky', '--archive', 'pexels'],
    );

    expect(result).toMatchObject({ status: 0 });
    expect(seen.at(-1)).toEqual({
      path: '/pexels/videos/search',
      authorization: 'test-pexels-key',
    });
    const found = readProjectJson<{ results: unknown[] }>(result.json?.['path'] as string);
    expect(found.results).toEqual([
      expect.objectContaining({
        archive: 'pexels',
        download_url: `${base}/pexels/42-hd.mp4`,
        licence: 'Pexels-License',
        author: 'Example Filmmaker',
        attribution: 'Video by Example Filmmaker on Pexels',
      }),
    ]);
  });

  it('reads a CC BY licence, its author and credit line from Wikimedia Commons', async () => {
    startRun();

    const result = await cli.start(
      ...['run', 'source.search', '--query', 'sky', '--kind', 'image', '--archive', 'wikimedia'],
    );

    const found = readProjectJson<{ results: unknown[] }>(result.json?.['path'] as string);
    expect(found.results).toEqual([
      expect.objectContaining({
        id: 'File:Test sky.png',
        kind: 'image',
        licence: 'CC BY 4.0',
        licence_url: 'https://creativecommons.org/licenses/by/4.0',
        author: 'Example Author',
        attribution:
          '"Test sky.png" by Example Author, CC BY 4.0 (https://creativecommons.org/licenses/by/4.0), via Wikimedia Commons',
      }),
    ]);
  });
});

describe('source.get, the master and the rights log', SLOW, () => {
  it('downloads a NASA rendition with its rights, delivers it, and lists it in the rights log', async () => {
    startRun();
    media = join(home, 'launch.mp4');
    execFileSync('ffmpeg', [
      ...['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=duration=2:size=640x360:rate=30'],
      ...['-f', 'lavfi', '-i', 'sine=duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p'],
      ...['-c:a', 'aac', '-shortest', media],
    ]);
    const search = (await cli.start('run', 'source.search', '--query', 'launch')).json?.[
      'asset_id'
    ] as string;

    const got = await cli.start('run', 'source.get', '--search', search, '--pick', '1');

    expect(got).toMatchObject({ status: 0, json: { type: 'video', parents: [search] } });
    const source = got.json?.['asset_id'] as string;
    expect(verdicts(got.json ?? {})).toEqual({ licence: 'pass', decodes: 'pass' });
    expect(seen.map((request) => request.path).slice(-2)).toEqual([
      '/nasa/asset/launch-1/collection.json',
      '/nasa/files/launch-1~large.mp4',
    ]);
    expect(readAssets(project).find((asset) => asset.id === source)?.rights).toEqual({
      source: 'https://images.nasa.gov/details/launch-1',
      licence: 'NASA-media-guidelines',
      ai_made: false,
      people: [],
      author: 'Test Photographer',
      attribution: '"Test launch", NASA/KSC/Test Photographer, NASA Image and Video Library',
    });

    approveFinal(cli, source);
    const master = cli.ok(
      ...['run', 'deliver.file', '--kind', 'video', '--source', source],
      ...['--deliverable', 'launch-master'],
    );
    expect(master).toMatchObject({ delivered: 'deliver/master/launch-master.mp4' });
    expect(verdicts(master)).toEqual({ decodes: 'pass', spec: 'pass' });
    /*
     * The same media packets as the source. Not the same bytes: with c2patool on the machine
     * running the tests, the master also carries a C2PA label.
     */
    expect(packets(join(project, 'deliver/master/launch-master.mp4'))).toBe(packets(media));
    // A copy encodes nothing.
    expect(
      readAssets(project).find((asset) => asset.id === master['asset_id'])?.made.settings,
    ).toMatchObject({ kind: 'video', encode: 'copy', encoder: 'none' });

    const rights = cli.ok(
      ...['run', 'deliver.file', '--kind', 'rights', '--deliverable', 'rights-log'],
    );
    expect(verdicts(rights)).toEqual({ decodes: 'pass', spec: 'pass' });
    const log = readFileSync(join(project, 'deliver/rights/rights-log.md'), 'utf8');
    expect(log.split('\n').slice(2, 7)).toEqual([
      '1 delivered file, made from 1 media source.',
      '',
      '## Delivered',
      '',
      '- `deliver/master/launch-master.mp4`',
    ]);
    expect(log).toContain(
      `| \`${source}\` | video | NASA-media-guidelines | Test Photographer | https://images.nasa.gov/details/launch-1 | "Test launch", NASA/KSC/Test Photographer, NASA Image and Video Library | \`deliver/master/launch-master.mp4\` |`,
    );
  });

  it('keeps the author, origin and credit line of an archive source through a library reuse in another project', async () => {
    // The earlier project: a NASA video, delivered as a master made from it.
    startRun();
    media = join(home, 'launch.mp4');
    execFileSync('ffmpeg', [
      ...['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=duration=2:size=640x360:rate=30'],
      ...['-c:v', 'libx264', '-pix_fmt', 'yuv420p', media],
    ]);
    const search = (await cli.start('run', 'source.search', '--query', 'launch')).json?.[
      'asset_id'
    ] as string;
    const source = (await cli.start('run', 'source.get', '--search', search, '--pick', '1')).json?.[
      'asset_id'
    ] as string;
    approveFinal(cli, source);
    const master = cli.ok(
      ...['run', 'deliver.file', '--kind', 'video', '--source', source],
      ...['--deliverable', 'launch-master'],
    )['asset_id'] as string;
    const earlier = project;
    project = makeTempDir('mycs-deliver-later-');
    try {
      // This project reuses the master, then delivers it with a rights log.
      startRun();
      const reused = cli.ok('library', 'reuse', master, '--from', earlier)['asset_id'] as string;
      approveFinal(cli, reused);
      cli.ok(
        ...['run', 'deliver.file', '--kind', 'video', '--source', reused],
        ...['--deliverable', 'promo'],
      );

      const rights = cli.ok(
        ...['run', 'deliver.file', '--kind', 'rights', '--deliverable', 'rights-log'],
      );

      expect(verdicts(rights)).toEqual({ decodes: 'pass', spec: 'pass' });
      expect(readFileSync(join(project, 'deliver/rights/rights-log.md'), 'utf8')).toContain(
        `| \`${reused}\` | video | NASA-media-guidelines | Test Photographer | https://images.nasa.gov/details/launch-1 | "Test launch", NASA/KSC/Test Photographer, NASA Image and Video Library | \`deliver/master/promo.mp4\` |`,
      );
    } finally {
      removeTempDir(earlier);
    }
  });

  it('fails with the result count when --pick is past the results', async () => {
    startRun();
    const search = (await cli.start('run', 'source.search', '--query', 'launch')).json?.[
      'asset_id'
    ] as string;

    const got = await cli.start('run', 'source.get', '--search', search, '--pick', '3');

    expect(got.status).toBe(1);
    expect(JSON.parse(got.stderr)).toEqual({
      error: `--pick 3 is not a result of ${search} (it has 1)`,
      hint: 'pass --pick 1 to 1',
    });
  });
});

describe('mycs run deliver.file', SLOW, () => {
  it('refuses with final_missing before the user passes the final gate, and writes nothing', () => {
    startRun();
    const source = add(pattern());

    const result = cli.json(
      ...['run', 'deliver.file', '--kind', 'video', '--source', source, '--deliverable', 'cut'],
    );

    expect(result).toMatchObject({ status: 3, json: { refused: true, code: 'final_missing' } });
    expect(existsSync(join(project, 'deliver', 'master'))).toBe(false);
    // It waits for the user: nothing went wrong, so the page shows no failure.
    expect(readEvents(project).at(-1)).toMatchObject({
      type: 'work.end',
      data: { outcome: 'dropped' },
    });
  });

  it('refuses a rejected source with delivery_blocked', () => {
    startRun();
    const source = add(pattern());
    cli.ok('asset', 'status', source, 'reject');
    approveFinal(cli);

    const result = cli.json(
      ...['run', 'deliver.file', '--kind', 'video', '--source', source, '--deliverable', 'cut'],
    );

    expect(result).toMatchObject({ status: 3, json: { refused: true, code: 'delivery_blocked' } });
  });

  it('refuses with final_stale a source that was only in the run at the pass, not a version, take or pick', () => {
    startRun();
    const source = add(pattern());
    approveFinal(cli);

    const result = cli.json(
      ...['run', 'deliver.file', '--kind', 'video', '--source', source, '--deliverable', 'cut'],
    );

    expect(result).toMatchObject({ status: 3, json: { refused: true, code: 'final_stale' } });
    expect(result.json?.['message']).toContain(
      `${source}, the file to deliver, was not a version, take or pick when the user passed the final gate`,
    );
    expect(existsSync(join(project, 'deliver', 'master'))).toBe(false);
  });

  it('refuses with final_stale subtitles from a text the user never saw: in the run at the pass, but not a version, take or pick', () => {
    startRun();
    const video = add(pattern());
    writeFileSync(join(project, 'sources', 'transcript.json'), JSON.stringify(TRANSCRIPT));
    const transcript = add('sources/transcript.json', 'text');
    approveFinal(cli, video);

    const result = cli.json(
      ...['run', 'deliver.file', '--kind', 'subtitles', '--source', transcript],
      ...['--video', video, '--deliverable', 'cut'],
    );

    expect(result).toMatchObject({ status: 3, json: { refused: true, code: 'final_stale' } });
    expect(result.json?.['message']).toContain(
      `${transcript}, the file to deliver, was not a version, take or pick when the user passed the final gate`,
    );
    expect(existsSync(join(project, 'deliver', 'subtitles'))).toBe(false);
  });

  it('refuses with final_stale subtitles made after the pass, with or without --video', () => {
    startRun();
    const video = add(pattern());
    writeFileSync(join(project, 'sources', 'transcript.json'), JSON.stringify(TRANSCRIPT));
    const transcript = add('sources/transcript.json', 'text');
    approveFinal(cli, video);
    const subtitles = makeSubtitles(transcript, '--video', video);
    const deliver = (...extra: string[]) =>
      cli.json(
        ...['run', 'deliver.file', '--kind', 'subtitles', '--source', subtitles],
        ...[...extra, '--deliverable', 'cut'],
      );

    for (const result of [deliver('--video', video), deliver()]) {
      expect(result).toMatchObject({ status: 3, json: { refused: true, code: 'final_stale' } });
      expect(result.json?.['message']).toContain(`cut-subtitles v1 (${subtitles}) was added`);
    }
    expect(existsSync(join(project, 'deliver', 'subtitles'))).toBe(false);
  });

  it('refuses a delivery and the end with run_stopped after the user stops the run', () => {
    startRun();
    const source = add(pattern());
    approveFinal(cli, source);
    cli.ok('stop', '--by', 'user', '--reason', 'Wrong talk');

    const delivery = cli.json(
      ...['run', 'deliver.file', '--kind', 'video', '--source', source, '--deliverable', 'cut'],
    );
    const end = cli.json('end');

    expect(delivery).toMatchObject({ status: 3, json: { refused: true, code: 'run_stopped' } });
    expect(end).toMatchObject({ status: 3, json: { refused: true, code: 'run_stopped' } });
    expect(existsSync(join(project, 'deliver', 'master'))).toBe(false);
  });

  it('refuses with asset_changed when the recorded file was replaced on disk after the pass', () => {
    startRun();
    const source = add(pattern());
    approveFinal(cli, source);
    const record = readAssets(project).find((item) => item.id === source)!;
    const other = makeSource(
      project,
      'other.mp4',
      2,
      ['testsrc=duration=2:size=320x240:rate=25'],
      '[0:v]null[v]',
    );
    copyFileSync(join(project, other), join(project, record.path));

    const result = cli.json(
      ...['run', 'deliver.file', '--kind', 'video', '--source', source, '--deliverable', 'cut'],
    );

    expect(result).toMatchObject({ status: 3, json: { refused: true, code: 'asset_changed' } });
    expect(result.json?.['message']).toContain(`The file of ${source} (${record.path}) changed`);
    expect(existsSync(join(project, 'deliver', 'master'))).toBe(false);
  });

  it('refuses to open or pass the final gate with asset_changed while a file of the run is not the recorded one', () => {
    startRun();
    const source = add(pattern());
    cli.ok('asset', 'status', source, 'pick');
    const record = readAssets(project).find((item) => item.id === source)!;
    const recorded = readFileSync(join(project, record.path));
    const harmless = makeSource(
      project,
      'harmless.mp4',
      2,
      ['testsrc=duration=2:size=320x240:rate=25'],
      '[0:v]null[v]',
    );
    // Other bytes under the recorded name while the user looks; the recorded ones go back after.
    copyFileSync(join(project, harmless), join(project, record.path));

    const open = cli.json('gate', 'open', 'final', '--title', 'Ship it?');
    writeFileSync(join(project, record.path), recorded);
    cli.ok('gate', 'open', 'final', '--title', 'Ship it?');
    copyFileSync(join(project, harmless), join(project, record.path));
    const pass = cli.json('gate', 'resolve', 'final', 'approve', '--by', 'user');

    for (const result of [open, pass]) {
      expect(result).toMatchObject({ status: 3, json: { refused: true, code: 'asset_changed' } });
      expect(result.json?.['message']).toContain(`The file of ${source} (${record.path}) changed`);
    }
    expect(readEvents(project).filter((event) => event.type === 'gate.resolve')).toEqual([]);
  });

  it('refuses with asset_changed when the asset record was rewritten to match a replaced file', () => {
    startRun();
    const source = add(pattern());
    approveFinal(cli, source);
    const record = readAssets(project).find((item) => item.id === source)!;
    const other = makeSource(
      project,
      'other.mp4',
      2,
      ['testsrc=duration=2:size=320x240:rate=25'],
      '[0:v]null[v]',
    );
    copyFileSync(join(project, other), join(project, record.path));
    // The record file is outside the event log: rewrite its hash to the new file's.
    const records = join(project, '.my-creative-studio', 'assets.jsonl');
    const otherHash = `sha256:${createHash('sha256')
      .update(readFileSync(join(project, other)))
      .digest('hex')}`;
    writeFileSync(records, readFileSync(records, 'utf8').replace(record.hash, otherHash));

    const result = cli.json(
      ...['run', 'deliver.file', '--kind', 'video', '--source', source, '--deliverable', 'cut'],
    );

    expect(result).toMatchObject({ status: 3, json: { refused: true, code: 'asset_changed' } });
    expect(result.json?.['message']).toContain(`the run recorded ${record.hash}`);
    expect(existsSync(join(project, 'deliver', 'master'))).toBe(false);
  });

  describe.skipIf(process.platform === 'win32')('a file swapped while the tool runs', () => {
    /*
     * An ffprobe first on PATH that, on its first start, moves another file over the asset's
     * recorded file (an atomic rename, as `mv` does), then runs the real ffprobe. The swap lands
     * after the delivery checked the hash and before its passes read the file.
     */
    function swapOnFirstProbe(recorded: string, other: string): void {
      const real = execFileSync('sh', ['-c', 'command -v ffprobe'], { encoding: 'utf8' }).trim();
      const bin = join(home, 'swap-bin');
      mkdirSync(bin);
      writeFileSync(
        join(bin, 'ffprobe'),
        [
          '#!/bin/sh',
          'if [ ! -e "$SWAP_DONE" ]; then',
          '  : > "$SWAP_DONE"',
          '  mv "$SWAP_FROM" "$SWAP_TO"',
          'fi',
          'exec "$SWAP_REAL" "$@"',
          '',
        ].join('\n'),
      );
      chmodSync(join(bin, 'ffprobe'), 0o755);
      extraEnv = {
        PATH: `${bin}${delimiter}${process.env['PATH'] ?? ''}`,
        SWAP_DONE: join(bin, 'done'),
        SWAP_FROM: join(project, other),
        SWAP_TO: join(project, recorded),
        SWAP_REAL: real,
      };
    }

    function swapped(): { source: string; good: string } {
      startRun();
      const source = add(pattern(3));
      approveFinal(cli, source);
      const record = readAssets(project).find((item) => item.id === source)!;
      const good = packets(join(project, record.path));
      const other = makeSource(
        project,
        'other.mp4',
        2,
        ['testsrc=duration=2:size=320x240:rate=25'],
        '[0:v]null[v]',
      );
      swapOnFirstProbe(record.path, other);
      return { source, good };
    }

    it('delivers the bytes it checked when the source is swapped during a master copy', () => {
      const { source, good } = swapped();

      cli.ok(
        ...['run', 'deliver.file', '--kind', 'video', '--source', source, '--deliverable', 'cut'],
      );

      expect(existsSync(extraEnv['SWAP_DONE']!)).toBe(true);
      expect(packets(join(project, 'deliver/master/cut.mp4'))).toBe(good);
    });

    it('delivers the bytes it checked when the source is swapped during an H.264 master', () => {
      const { source } = swapped();

      cli.ok(
        ...['run', 'deliver.file', '--kind', 'video', '--source', source, '--encode', 'h264'],
        ...['--deliverable', 'cut'],
      );

      expect(existsSync(extraEnv['SWAP_DONE']!)).toBe(true);
      const probe = ffprobe(project, 'deliver/master/cut.mp4');
      expect(Number(probe.format.duration)).toBeCloseTo(3, 0);
      expect(probe.streams.find((stream) => stream.codec_type === 'video')).toMatchObject({
        width: 640,
        height: 360,
      });
    });

    it('delivers the bytes it checked when the source is swapped during a platform encode', () => {
      const { source } = swapped();

      cli.ok(
        ...['run', 'deliver.platform', '--source', source, '--platform', 'reels'],
        ...['--deliverable', 'clip-1'],
      );

      expect(existsSync(extraEnv['SWAP_DONE']!)).toBe(true);
      const probe = ffprobe(project, 'deliver/reels/clip-1.mp4');
      expect(Number(probe.format.duration)).toBeCloseTo(3, 0);
    });
  });

  it('makes SRT and VTT subtitles as versions the user sees, and delivers those same files, timed to the video', () => {
    startRun();
    const video = add(pattern());
    writeFileSync(join(project, 'sources', 'transcript.json'), JSON.stringify(TRANSCRIPT));
    const transcript = add('sources/transcript.json', 'text');
    // A failed coverage check of a transcript that is not picked blocks nothing.
    cli.ok(
      ...['check', 'record', '--asset', transcript, '--kind', 'measured'],
      ...['--name', 'covers-source', '--verdict', 'fail'],
    );
    const madeSrt = cli.ok(
      ...['run', 'subtitles.make', '--source', transcript, '--video', video],
      ...['--deliverable', 'cut-subtitles'],
    );
    const madeVtt = cli.ok(
      ...['run', 'subtitles.make', '--source', transcript, '--video', video],
      ...['--format', 'vtt', '--deliverable', 'cut-subtitles-vtt'],
    );
    approveFinal(cli, video);

    const srt = cli.ok(
      ...['run', 'deliver.file', '--kind', 'subtitles', '--source', String(madeSrt['asset_id'])],
      ...['--video', video, '--deliverable', 'cut'],
    );
    const vtt = cli.ok(
      ...['run', 'deliver.file', '--kind', 'subtitles', '--source', String(madeVtt['asset_id'])],
      ...['--video', video, '--deliverable', 'cut'],
    );

    expect(madeSrt).toMatchObject({
      type: 'text',
      parents: [transcript, video],
      version: { deliverable: 'cut-subtitles', version: 1 },
    });
    expect(verdicts(madeSrt)).toEqual({ decodes: 'pass', spec: 'pass' });
    expect(srt).toMatchObject({
      delivered: 'deliver/subtitles/cut.srt',
      parents: [madeSrt['asset_id'], video],
    });
    expect(verdicts(srt)).toEqual({ decodes: 'pass', spec: 'pass' });
    // What ships is byte for byte the file the user saw at the final gate.
    expect(readFileSync(join(project, 'deliver/subtitles/cut.srt'), 'utf8')).toBe(
      readFileSync(join(project, String(madeSrt['path'])), 'utf8'),
    );
    expect(readFileSync(join(project, 'deliver/subtitles/cut.srt'), 'utf8')).toBe(
      [
        '1',
        '00:00:00,200 --> 00:00:01,400',
        'Here is the test card.',
        '',
        '2',
        '00:00:01,600 --> 00:00:02,900',
        'It ends here.',
        '',
      ].join('\n'),
    );
    expect(vtt).toMatchObject({ delivered: 'deliver/subtitles/cut.vtt' });
    expect(readFileSync(join(project, 'deliver/subtitles/cut.vtt'), 'utf8')).toBe(
      [
        'WEBVTT',
        '',
        '00:00:00.200 --> 00:00:01.400',
        'Here is the test card.',
        '',
        '00:00:01.600 --> 00:00:02.900',
        'It ends here.',
        '',
      ].join('\n'),
    );
  });

  it('fails the spec check of subtitles that run past the video, and ships nothing', () => {
    startRun();
    const video = add(pattern(1));
    writeFileSync(join(project, 'sources', 'transcript.json'), JSON.stringify(TRANSCRIPT));
    const transcript = add('sources/transcript.json', 'text');
    const made = cli.ok(
      ...['run', 'subtitles.make', '--source', transcript, '--video', video],
      ...['--deliverable', 'cut-subtitles'],
    );
    approveFinal(cli, video);

    const result = cli.json(
      ...['run', 'deliver.file', '--kind', 'subtitles', '--source', String(made['asset_id'])],
      ...['--video', video, '--deliverable', 'cut'],
    );

    expect(verdicts(made)).toEqual({ decodes: 'pass', spec: 'fail' });
    expect(result).toMatchObject({ status: 3, json: { code: 'delivery_blocked' } });
    expect(existsSync(join(project, 'deliver/subtitles/cut.srt'))).toBe(false);
  });

  it('encodes a master in H.264 on request and records the encoder', () => {
    startRun();
    const source = add(pattern());
    approveFinal(cli, source);

    const master = cli.ok(
      ...['run', 'deliver.file', '--kind', 'video', '--source', source, '--encode', 'h264'],
      ...['--deliverable', 'cut-16x9'],
    );

    expect(verdicts(master)).toEqual({ decodes: 'pass', spec: 'pass' });
    const probe = ffprobe(project, 'deliver/master/cut-16x9.mp4');
    expect(probe.streams.map((stream) => [stream.codec_type, stream.codec_name])).toEqual([
      ['video', 'h264'],
      ['audio', 'aac'],
    ]);
    expect(
      readAssets(project).find((asset) => asset.id === master['asset_id'])?.made.settings,
    ).toMatchObject({
      kind: 'video',
      encoder: 'libx264',
      encoder_fallback: 'MYCS_HW_VIDEO=0 is set',
      c2pa: expect.objectContaining({ status: expect.stringMatching(/^(applied|skipped)$/) }),
    });
  });

  it('never replaces a delivered file', () => {
    startRun();
    const source = add(pattern());
    approveFinal(cli, source);
    const deliver = () =>
      cli.json(
        ...['run', 'deliver.file', '--kind', 'video', '--source', source, '--deliverable', 'cut'],
      );
    expect(deliver().status).toBe(0);

    const again = deliver();

    expect(again).toMatchObject({ status: 3, json: { code: 'already_delivered' } });
    expect(again.json?.['message']).toContain(
      `deliver/master/cut.mp4 exists: ${source} is no version of a deliverable.`,
    );
  });

  it('delivers a zip and lists its entries', () => {
    startRun();
    writeFileSync(join(project, 'work', 'notes.txt'), 'notes');
    // The studio's own zip writer: no zip program on every machine (Windows has none).
    writeZip(join(project, 'work'), ['notes.txt'], join(project, 'sources', 'project.zip'));
    const archive = add('sources/project.zip', 'other');
    approveFinal(cli, archive);

    const zip = cli.ok(
      ...['run', 'deliver.file', '--kind', 'archive', '--source', archive],
      ...['--deliverable', 'project-files'],
    );

    expect(zip).toMatchObject({ delivered: 'deliver/archive/project-files.zip' });
    expect(verdicts(zip)).toEqual({ decodes: 'pass', spec: 'pass' });
  });
});

describe('redelivery of a later approved version', SLOW, () => {
  /**
   * Records `seconds` of the test pattern as the next version of `deliverable`, with `licence`;
   * returns its asset id. Each length makes other bytes, so each version is its own file.
   */
  function version(deliverable: string, seconds: number, licence = 'public-domain'): string {
    const path = makeSource(
      project,
      `${deliverable}-${seconds}.mp4`,
      seconds,
      [`testsrc2=duration=${seconds}:size=640x360:rate=30`],
      '[0:v]null[v]',
    );
    const asset = cli.ok('asset', 'add', path, '--licence', licence, '--source', 'lavfi')[
      'asset_id'
    ] as string;
    cli.ok('version', 'add', deliverable, '--asset', asset);
    return asset;
  }

  const master = (source: string, deliverable = 'cut') =>
    cli.json(
      ...['run', 'deliver.file', '--kind', 'video', '--source', source],
      ...['--deliverable', deliverable],
    );

  const rightsLog = () =>
    cli.json('run', 'deliver.file', '--kind', 'rights', '--deliverable', 'rights-log');

  it('moves the earlier file to deliver/superseded/, records the supersede and writes the new file', () => {
    startRun();
    const v1 = version('cut', 2);
    approveFinal(cli);
    const first = master(v1).json ?? {};
    const old = readFileSync(join(project, 'deliver/master/cut.mp4'));
    const v2 = version('cut', 3);
    approveFinal(cli);

    const second = master(v2);

    const moved = `deliver/superseded/cut.${String(first['asset_id'])}.mp4`;
    expect(second).toMatchObject({
      status: 0,
      json: {
        delivered: 'deliver/master/cut.mp4',
        superseded: [{ asset: first['asset_id'], path: moved }],
      },
    });
    // Moved, never deleted: the same bytes under the new name, and the new file in place.
    expect(readFileSync(join(project, moved)).equals(old)).toBe(true);
    expect(readFileSync(join(project, 'deliver/master/cut.mp4')).equals(old)).toBe(false);
    const added = readEvents(project).findLast((event) => event.type === 'asset.add');
    expect(added?.data).toMatchObject({
      asset: second.json?.['asset_id'],
      deliver: { platform: 'master', deliverable: 'cut' },
      supersedes: [{ asset: first['asset_id'], path: moved }],
    });
  });

  it('refuses with already_delivered the same version again, an older version, another deliverable and an unpassed version', () => {
    startRun();
    const v1 = version('cut', 2);
    const v2 = version('cut', 3);
    const teaser = version('teaser', 4);
    approveFinal(cli);
    expect(master(v2).status).toBe(0);
    const refusal = (result: ReturnType<typeof master>) => ({
      status: result.status,
      code: result.json?.['code'],
      why: String(result.json?.['message']).split('. A delivered file')[0],
    });

    expect(refusal(master(v2))).toEqual({
      status: 3,
      code: 'already_delivered',
      why: 'deliver/master/cut.mp4 exists: it is cut v2 already',
    });
    expect(refusal(master(v1))).toEqual({
      status: 3,
      code: 'already_delivered',
      why: 'deliver/master/cut.mp4 exists: it holds cut v2, a later version than v1',
    });
    expect(refusal(master(teaser))).toEqual({
      status: 3,
      code: 'already_delivered',
      why: 'deliver/master/cut.mp4 exists: it is the file of another deliverable, not of teaser',
    });

    // With the final gate auto, no pass of the user covers v3, so it cannot replace v2.
    cli.ok('gates', 'set', '--gate', 'final', '--mode', 'auto', '--by', 'user');
    const v3 = version('cut', 5);
    expect(refusal(master(v3))).toEqual({
      status: 3,
      code: 'already_delivered',
      why: 'deliver/master/cut.mp4 exists: the user has not passed cut v3 at the final gate',
    });
    // Nothing moved: the delivered file and no superseded folder.
    expect(existsSync(join(project, 'deliver/superseded'))).toBe(false);
  });

  it('replaces the file with a later version on a free run, which asks at no gate', () => {
    cli.ok('init');
    cli.ok('run', 'start', '--title', 'Archive cut', '--size', 'quick');
    const first = master(version('cut', 2)).json ?? {};

    const second = master(version('cut', 3));

    expect(second).toMatchObject({ status: 0 });
    expect(
      existsSync(join(project, `deliver/superseded/cut.${String(first['asset_id'])}.mp4`)),
    ).toBe(true);
  });

  it('replaces the files made from a version, such as a JPEG and a crop, with those of the next one', () => {
    startRun();
    const deliverSet = (size: number) => {
      const file = `sources/poster-${size}.png`;
      const pattern = ['-f', 'lavfi', '-i', `testsrc2=size=${size}x1600`, '-frames:v', '1'];
      execFileSync('ffmpeg', ['-v', 'error', ...pattern, join(project, file)]);
      const asset = add(file, 'image');
      cli.ok('version', 'add', 'poster', '--asset', asset);
      const make = (tool: string, source: string, slot: string, ...options: string[]) =>
        cli.ok('run', tool, '--source', source, '--slot', slot, ...options)['asset_id'] as string;
      const web = make('image.format', asset, 'poster-web', '--format', 'web.jpg');
      const crop = make('image.crop', asset, 'poster-post', '--size', 'instagram.post');
      const post = make('image.format', crop, 'poster-post', '--format', 'web.jpg');
      approveFinal(cli);
      return [
        ['poster', web],
        ['poster-post', post],
      ].map(([name, source]) =>
        cli.json(
          ...['run', 'deliver.file', '--kind', 'image', '--source', source!],
          ...['--deliverable', name!],
        ),
      );
    };
    const first = deliverSet(1200);
    expect(first.map((result) => result.status)).toEqual([0, 0]);

    const second = deliverSet(1300);

    expect(second.map(({ status, json }) => [status, json?.['delivered']])).toEqual([
      [0, 'deliver/images/poster.jpg'],
      [0, 'deliver/images/poster-post.jpg'],
    ]);
    // The feed names no folder as a platform.
    expect(JSON.stringify(cli.ok('status', '--json'))).not.toContain('for images');
    expect(second.map(({ json }) => json?.['superseded'])).toEqual(
      first.map(({ json }) => [expect.objectContaining({ asset: json?.['asset_id'] })]),
    );
  });

  it('names at the end of a free run the delivered file that a newer version left behind', () => {
    cli.ok('init');
    cli.ok('run', 'start', '--title', 'Archive cut', '--size', 'quick');
    const v1 = version('cut', 2);
    const first = master(v1).json ?? {};
    const v2 = version('cut', 3);
    cli.ok('asset', 'status', v1, 'reject');

    expect(cli.ok('end')).toMatchObject({
      outdated_deliveries: [
        {
          asset: first['asset_id'],
          delivered_as: 'cut',
          deliverable: 'cut',
          version: 1,
          newest: 2,
        },
      ],
    });

    cli.ok('note', 'add', 'Send me the new cut', '--asset', v2, '--by', 'user');
    expect(master(v2).status).toBe(0);
    expect(cli.ok('end')).not.toHaveProperty('outdated_deliveries');
  });

  it('refuses with already_delivered a file that no delivery of this run made', () => {
    startRun();
    const v1 = version('cut', 2);
    approveFinal(cli);
    mkdirSync(join(project, 'deliver', 'master'), { recursive: true });
    writeFileSync(join(project, 'deliver/master/cut.mp4'), 'a file put here by hand');

    const result = master(v1);

    expect(result).toMatchObject({ status: 3, json: { code: 'already_delivered' } });
    expect(result.json?.['message']).toContain(
      'deliver/master/cut.mp4 exists: no delivery of this run made it',
    );
    expect(readFileSync(join(project, 'deliver/master/cut.mp4'), 'utf8')).toBe(
      'a file put here by hand',
    );
  });

  it('checks only the current deliveries in the rights log, and lists the superseded ones apart', () => {
    startRun();
    // v1 has no licence on record, as a render made before its parents were recorded.
    const v1 = version('cut', 2, 'unknown');
    approveFinal(cli);
    const first = master(v1).json ?? {};

    // A current delivery with no licence fails the rights log, as before.
    const failed = rightsLog();
    expect(failed).toMatchObject({ status: 3, json: { code: 'delivery_blocked' } });
    expect(existsSync(join(project, 'deliver/rights/rights-log.md'))).toBe(false);

    const v2 = version('cut', 3);
    approveFinal(cli);
    expect(master(v2).status).toBe(0);
    const passed = rightsLog();

    expect(passed.status).toBe(0);
    expect(verdicts(passed.json ?? {})).toEqual({ decodes: 'pass', spec: 'pass' });
    const log = readFileSync(join(project, 'deliver/rights/rights-log.md'), 'utf8');
    expect(log).toContain('1 delivered file, made from 1 media source.');
    expect(log).toContain(`| \`${v2}\` | video | public-domain |`);
    const superseded = log.split('## Superseded, not part of the delivered set')[1] ?? '';
    expect(superseded).toContain(
      `- \`deliver/superseded/cut.${String(first['asset_id'])}.mp4\`: cut for master, replaced by`,
    );
    expect(superseded).toContain(`\`${v1}\` (video, licence unknown)`);
  });

  it('names a file whose joined licence has an unverified part', () => {
    startRun();
    const cut = version('cut', 2, 'own AND unverified');
    approveFinal(cli);
    expect(master(cut).status).toBe(0);

    expect(rightsLog().status).toBe(0);

    const log = readFileSync(join(project, 'deliver/rights/rights-log.md'), 'utf8');
    expect(log.split('## Rights not verified')[1]).toContain(`\`${cut}\``);
  });

  it('replaces the rights log only after the delivered set changed', () => {
    startRun();
    const v1 = version('cut', 2);
    approveFinal(cli);
    expect(master(v1).status).toBe(0);
    const first = rightsLog().json ?? {};

    const same = rightsLog();
    expect(same).toMatchObject({ status: 3, json: { code: 'already_delivered' } });
    expect(same.json?.['message']).toContain('it already lists the current deliveries');

    const v2 = version('cut', 3);
    approveFinal(cli);
    expect(master(v2).status).toBe(0);
    const again = rightsLog();

    expect(again).toMatchObject({
      status: 0,
      json: {
        delivered: 'deliver/rights/rights-log.md',
        superseded: [
          {
            asset: first['asset_id'],
            path: `deliver/superseded/rights-log.${String(first['asset_id'])}.md`,
          },
        ],
      },
    });
    expect(
      readFileSync(
        join(project, `deliver/superseded/rights-log.${String(first['asset_id'])}.md`),
        'utf8',
      ),
    ).toContain('## Delivered');
  });
});
