import { appendFileSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readAssets, readEvents } from '../src/core/index.js';
import { FAKE_TOOL_BUNDLE, WITH_BUDGET, approveFinal, cliRunner } from './cli/bundle.js';
import { makeSource } from './cli/media.js';
import { SLOW } from './slow.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

/*
 * The upload add-on against a fake YouTube Data API (a resumable videos.insert): the test bundle
 * points the platform URL at this server (`MYCS_TEST_PROVIDER_URL`), so no test ever reaches a
 * real platform account.
 */

const TOKEN = 'test-youtube-token-0000';

let project: string;
let home: string;
let server: Server;
let base: string;
let tokenStatus = 200;
const seen: {
  method: string;
  path: string;
  authorization: string | undefined;
  body: string;
  bytes: number;
}[] = [];

function answer(request: IncomingMessage, response: ServerResponse): void {
  const chunks: Buffer[] = [];
  request.on('data', (chunk: Buffer) => chunks.push(chunk));
  request.on('end', () => {
    const body = Buffer.concat(chunks);
    seen.push({
      method: request.method ?? '',
      path: request.url ?? '',
      authorization: request.headers.authorization,
      body:
        request.headers['content-type']?.startsWith('application/json') === true
          ? body.toString('utf8')
          : '',
      bytes: body.length,
    });
    if (request.headers.authorization !== `Bearer ${TOKEN}` || tokenStatus !== 200) {
      response.writeHead(tokenStatus === 200 ? 401 : tokenStatus, {
        'Content-Type': 'application/json',
      });
      response.end(JSON.stringify({ error: { code: 401, message: 'Invalid Credentials' } }));
    } else if (
      request.method === 'POST' &&
      request.url?.startsWith('/youtube/upload/youtube/v3/videos?') === true
    ) {
      response.writeHead(200, { Location: `${base}/youtube/upload/session-1` });
      response.end();
    } else if (request.method === 'PUT' && request.url === '/youtube/upload/session-1') {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(
        JSON.stringify({
          kind: 'youtube#video',
          id: 'vid-0001',
          status: { privacyStatus: 'private' },
        }),
      );
    } else {
      response.writeHead(404);
      response.end();
    }
  });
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

let token: string | undefined;

beforeEach(() => {
  project = makeTempDir('mycs-upload-');
  home = makeTempDir('mycs-home-');
  seen.length = 0;
  tokenStatus = 200;
  token = TOKEN;
});

afterEach(() => {
  removeTempDir(project);
  removeTempDir(home);
});

const cli = cliRunner({
  project: () => project,
  home: () => home,
  bundle: FAKE_TOOL_BUNDLE,
  env: () => ({
    MYCS_HW_VIDEO: '0',
    MYCS_TEST_PROVIDER_URL: base,
    ...(token === undefined ? {} : { YOUTUBE_ACCESS_TOKEN: token }),
  }),
});

// A token of the machine running the tests must never reach the fake server or a test result.
delete process.env['YOUTUBE_ACCESS_TOKEN'];

function enable(): void {
  writeFileSync(
    join(home, 'settings.json'),
    JSON.stringify({ upload: { platforms: ['youtube'] } }),
  );
}

/**
 * A run with one source and, after the user passed the final gate, its delivered master.
 */
function delivered(): { source: string; master: string } {
  cli.ok('init');
  cli.ok('run', 'start', '--title', 'Launch', '--size', 'quick', ...WITH_BUDGET);
  const media = makeSource(
    project,
    'pattern.mp4',
    2,
    ['testsrc2=duration=2:size=640x360:rate=30'],
    '[0:v]null[v]',
  );
  const source = cli.ok(
    ...['asset', 'add', media, '--licence', 'public-domain', '--source', 'lavfi'],
  )['asset_id'] as string;
  approveFinal(cli, source);
  const master = cli.ok(
    ...['run', 'deliver.file', '--kind', 'video', '--source', source, '--deliverable', 'launch'],
  )['asset_id'] as string;
  return { source, master };
}

/**
 * Runs `mycs upload` without blocking this process, so the fake server in it can answer.
 */
async function upload(asset: string, ...extra: string[]) {
  const result = await cli.start(
    ...['upload', asset, '--to', 'youtube', '--title', 'Launch day', ...extra],
  );
  return { ...result, printed: JSON.stringify(result.json ?? {}) + result.stderr };
}

function types(): string[] {
  return readEvents(project)
    .map((event) => event.type)
    .filter((type) => type.startsWith('upload.') || type === 'warn');
}

describe('mycs upload', SLOW, () => {
  it('posts a delivered file in the user name and records the platform id and address', async () => {
    enable();
    const { master } = delivered();

    const result = await upload(master, '--description', 'Made with test media', '--by', 'user');

    expect(result).toMatchObject({
      status: 0,
      json: {
        type: 'upload.done',
        asset: master,
        platform: 'youtube',
        video_id: 'vid-0001',
        url: 'https://www.youtube.com/watch?v=vid-0001',
        privacy: 'private',
      },
    });
    expect(seen.map(({ method, path, authorization }) => [method, path, authorization])).toEqual([
      [
        'POST',
        '/youtube/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
        `Bearer ${TOKEN}`,
      ],
      ['PUT', '/youtube/upload/session-1', `Bearer ${TOKEN}`],
    ]);
    expect(JSON.parse(seen[0]!.body)).toEqual({
      snippet: { title: 'Launch day', description: 'Made with test media', categoryId: '22' },
      status: {
        privacyStatus: 'private',
        selfDeclaredMadeForKids: false,
        containsSyntheticMedia: false,
      },
    });
    expect(seen[1]!.bytes).toBe(statSync(join(project, 'deliver/master/launch.mp4')).size);
    expect(types()).toEqual(['upload.start', 'upload.done']);
    expect(readEvents(project).find((event) => event.type === 'upload.start')?.by).toBe('user');
    // The token is never printed or logged.
    expect(result.printed).not.toContain(TOKEN);
    expect(
      readFileSync(join(project, '.my-creative-studio', 'events.jsonl'), 'utf8'),
    ).not.toContain(TOKEN);

    const again = await upload(master, '--by', 'user');

    expect(again).toMatchObject({ status: 3, json: { refused: true, code: 'already_uploaded' } });
    expect(seen).toHaveLength(2);
  });

  it('refuses with upload_disabled until the user turns the add-on on in the home settings', async () => {
    const { master } = delivered();

    const result = await upload(master, '--by', 'user');

    expect(result).toMatchObject({ status: 3, json: { refused: true, code: 'upload_disabled' } });
    expect(result.json?.['message']).toContain(`"upload": {"platforms": ["youtube"]}`);
    expect(seen).toEqual([]);
  });

  it('refuses an upload the agent asks for on its own with needs_user', async () => {
    enable();
    const { master } = delivered();

    const result = await upload(master, '--by', 'agent');

    expect(result).toMatchObject({ status: 3, json: { refused: true, code: 'needs_user' } });
    expect(types()).toEqual([]);
  });

  it('refuses a file that was not delivered with not_delivered, naming the delivered files', async () => {
    enable();
    const { source, master } = delivered();

    const result = await upload(source, '--by', 'user');

    expect(result).toMatchObject({ status: 3, json: { refused: true, code: 'not_delivered' } });
    expect(result.json?.['message']).toContain(`Delivered files: ${master} (master/launch).`);
    expect(seen).toEqual([]);
  });

  it('refuses with run_stopped after the user stops the run, and posts nothing', async () => {
    enable();
    const { master } = delivered();
    cli.ok('stop', '--by', 'user', '--reason', 'Not this one');

    const result = await upload(master, '--by', 'user');

    expect(result).toMatchObject({ status: 3, json: { refused: true, code: 'run_stopped' } });
    expect(seen).toEqual([]);
    expect(types()).toEqual([]);
  });

  it('refuses with asset_changed when the delivered file changed on disk, and posts nothing', async () => {
    enable();
    const { master } = delivered();
    // The upload sends the recorded file of the delivered asset.
    const record = readAssets(project).find((item) => item.id === master)!;
    appendFileSync(join(project, record.path), 'not the delivered file');

    const result = await upload(master, '--by', 'user');

    expect(result).toMatchObject({ status: 3, json: { refused: true, code: 'asset_changed' } });
    expect(result.json?.['message']).toContain(`The file of ${master} (${record.path}) changed`);
    expect(seen).toEqual([]);
    expect(types()).toEqual([]);
  });

  it.skipIf(process.platform === 'win32')(
    'sends the bytes it checked when the delivered file is swapped after the check',
    async () => {
      const { master } = delivered();
      const record = readAssets(project).find((item) => item.id === master)!;
      const recorded = join(project, record.path);
      const size = statSync(recorded).size;
      const other = join(project, 'other.mp4');
      writeFileSync(other, Buffer.concat([readFileSync(recorded), Buffer.alloc(4096, 1)]));
      // keys_command runs after the hash check and before the send: it swaps the file there.
      token = undefined;
      writeFileSync(
        join(home, 'settings.json'),
        JSON.stringify({
          upload: { platforms: ['youtube'] },
          keys_command: `mv '${other}' '${recorded}' && echo YOUTUBE_ACCESS_TOKEN=${TOKEN}`,
        }),
      );

      const result = await upload(master, '--by', 'user');

      expect(result).toMatchObject({ status: 0, json: { type: 'upload.done' } });
      expect(statSync(recorded).size).toBe(size + 4096);
      expect(seen[1]!.bytes).toBe(size);
    },
  );

  it('refuses with upload_not_authorised when there is no token, and asks nothing in chat', async () => {
    enable();
    const { master } = delivered();
    token = undefined;

    const result = await upload(master, '--by', 'user');

    expect(result).toMatchObject({
      status: 3,
      json: { refused: true, code: 'upload_not_authorised' },
    });
    expect(result.json?.['message']).toContain('YOUTUBE_ACCESS_TOKEN is not in the environment');
    expect(seen).toEqual([]);
    expect(types()).toEqual([]);
  });

  it('refuses with upload_not_authorised when the platform refuses the token, and logs a warning', async () => {
    enable();
    const { master } = delivered();
    tokenStatus = 403;

    const result = await upload(master, '--by', 'user');

    expect(result).toMatchObject({
      status: 3,
      json: { refused: true, code: 'upload_not_authorised' },
    });
    expect(types()).toEqual(['upload.start', 'warn']);
    expect(result.printed).not.toContain(TOKEN);
  });
});
