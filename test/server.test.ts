import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { request } from 'node:http';
import { networkInterfaces } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type EventInput,
  appendAsset,
  appendEvent,
  initProject,
  processOwner,
  readAssets,
  readEvents,
} from '../src/core/index.js';
import { projectKey } from '../src/core/library.js';
import { startListening } from '../src/core/listeners.js';
import { SLOW } from './slow.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const bundle = join(repoRoot, 'dist', 'mycs.mjs');
const isWindows = process.platform === 'win32';

// A private network address of this machine, to prove a non-loopback bind; none on some runners.
const lanAddress = Object.values(networkInterfaces())
  .flat()
  .find((address) => address?.family === 'IPv4' && !address.internal)?.address;

const cleanups: (() => void)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function tempDir(prefix: string): string {
  const dir = makeTempDir(prefix);
  cleanups.push(() => removeTempDir(dir));
  return dir;
}

const userStart: EventInput = {
  run: 'r1',
  by: 'user',
  type: 'run.start',
  data: { title: 'Night drive', size: 'standard', budget_usd: 20, gates: 'checkpoints' },
};

const askGate: EventInput = {
  run: 'r1',
  by: 'agent',
  type: 'gate.open',
  data: { gate: 'concept-and-budget', title: 'Pick a concept', options: ['city-lights', 'notes'] },
};

interface Studio {
  dir: string;
  home: string;
  url: string;
  child: ChildProcess;
}

/**
 * Makes a project with the given events and starts `mycs serve` on it from the built bundle.
 * The server is stopped with SIGTERM after the test.
 */
async function serve(...events: EventInput[]): Promise<Studio> {
  return serveWith([], ...events);
}

/**
 * Like `serve`, with extra `mycs serve` arguments such as `--host <address>`.
 */
async function serveWith(args: string[], ...events: EventInput[]): Promise<Studio> {
  const dir = tempDir('mycs-serve-');
  const home = tempDir('mycs-serve-home-');
  initProject(dir);
  for (const event of events) appendEvent(dir, event);
  const { url, child } = await startServe(dir, home, args);
  return { dir, home, url, child };
}

async function startServe(
  dir: string,
  home: string,
  args: string[] = [],
): Promise<{ url: string; child: ChildProcess; warnings: () => string }> {
  const child = spawn(process.execPath, [bundle, 'serve', '--project', dir, ...args], {
    env: { ...process.env, MY_CREATIVE_STUDIO_HOME: home },
  });
  cleanups.push(() => stopServe(child));
  let errors = '';
  child.stderr?.on('data', (chunk: Buffer) => {
    errors += chunk.toString();
  });
  const line = await new Promise<string>((done, fail) => {
    let out = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      out += chunk.toString();
      if (out.includes('\n')) done(out.split('\n')[0] ?? '');
    });
    child.on('exit', (code) => fail(new Error(`mycs serve exited with ${code}: ${out}`)));
  });
  return { url: (JSON.parse(line) as { url: string }).url, child, warnings: () => errors };
}

function stopServe(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return Promise.resolve();
  return new Promise((done) => {
    child.once('exit', () => done());
    child.kill('SIGTERM');
  });
}

interface HttpResult {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/*
 * One HTTP request with full control of the headers (Host and Origin included), as a browser or
 * another web page would send it.
 */
function http(
  url: string,
  path: string,
  options: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<HttpResult> {
  return new Promise((done, fail) => {
    const req = request(
      new URL(path, url),
      { method: options.method ?? 'GET', headers: options.headers },
      (res) => {
        let body = '';
        res.setEncoding('latin1');
        res.on('data', (chunk: string) => (body += chunk));
        res.on('end', () => done({ status: res.statusCode ?? 0, headers: res.headers, body }));
      },
    );
    req.on('error', fail);
    req.end(options.body);
  });
}

function post(url: string, path: string, body: unknown, headers: Record<string, string> = {}) {
  return http(url, path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: url, ...headers },
    body: JSON.stringify(body),
  });
}

interface SseMessage {
  event: string;
  id?: string;
  data: string;
  receivedAt: number;
}

/*
 * Opens /api/stream and collects its messages until `close` is called.
 */
function openStream(url: string, headers: Record<string, string> = {}) {
  const messages: SseMessage[] = [];
  let buffer = '';
  const req = request(new URL('/api/stream', url), { headers }, (res) => {
    res.setEncoding('utf8');
    res.on('data', (chunk: string) => {
      buffer += chunk;
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() ?? '';
      for (const block of blocks) {
        const message: SseMessage = { event: 'message', data: '', receivedAt: Date.now() };
        for (const line of block.split('\n')) {
          const [field, ...rest] = line.split(': ');
          const value = rest.join(': ');
          if (field === 'event') message.event = value;
          if (field === 'id') message.id = value;
          if (field === 'data') message.data = value;
        }
        if (block.startsWith('event:')) messages.push(message);
      }
    });
  });
  req.on('error', () => {});
  req.end();
  cleanups.push(() => req.destroy());
  return {
    messages,
    async waitFor(test: (messages: SseMessage[]) => boolean, timeoutMs = 3000): Promise<void> {
      const deadline = Date.now() + timeoutMs;
      while (!test(messages)) {
        if (Date.now() > deadline) throw new Error(`stream timeout: ${JSON.stringify(messages)}`);
        await new Promise((done) => setTimeout(done, 10));
      }
    },
  };
}

function lastEvent(dir: string) {
  return readEvents(dir).at(-1);
}

/**
 * The `asset.add` of `asset` in run r1, with the hash of `bytes` as the run recorded it.
 */
function added(asset: string, bytes: string): EventInput {
  const hash = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
  return { run: 'r1', by: 'studio', type: 'asset.add', data: { asset, hash } };
}

function addAsset(dir: string, path: string, id: string): void {
  const bytes = existsSync(join(dir, path)) ? readFileSync(join(dir, path)) : Buffer.alloc(0);
  appendAsset(dir, {
    id,
    path,
    type: 'video',
    hash: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
    parents: [],
    made: { tool: 'test', deterministic: true },
    cost_usd: 0,
    rights: { source: null, licence: 'CC0-1.0', ai_made: false, people: [] },
  });
}

describe('mycs serve', SLOW, () => {
  // On Windows a kill ends the process with no SIGTERM handler, so serve.json stays behind.
  it.skipIf(isWindows)('prints its URL, writes serve.json, and removes it on SIGTERM', async () => {
    const studio = await serve(userStart);

    expect(studio.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const recordFile = join(studio.dir, '.my-creative-studio', 'serve.json');
    expect(JSON.parse(readFileSync(recordFile, 'utf8'))).toMatchObject({
      url: studio.url,
      pid: studio.child.pid,
    });

    await stopServe(studio.child);
    expect(existsSync(recordFile)).toBe(false);
  });

  it('reuses the server already running for the project', async () => {
    const studio = await serve(userStart);

    const second = spawnSync(process.execPath, [bundle, 'serve', '--project', studio.dir], {
      encoding: 'utf8',
      env: { ...process.env, MY_CREATIVE_STUDIO_HOME: studio.home },
    });

    expect(second.status).toBe(0);
    expect(JSON.parse(second.stdout)).toEqual({ url: studio.url, reused: true });
  });

  it('with --status prints the URL of the running server and exits', async () => {
    const studio = await serve(userStart);

    const status = spawnSync(
      process.execPath,
      [bundle, 'serve', '--status', '--project', studio.dir],
      { encoding: 'utf8', env: { ...process.env, MY_CREATIVE_STUDIO_HOME: studio.home } },
    );

    expect(status.status).toBe(0);
    expect(JSON.parse(status.stdout)).toEqual({ url: studio.url });
  });

  it('with --status and no server running exits 1 with a hint, and starts none', () => {
    const dir = tempDir('mycs-serve-');
    const home = tempDir('mycs-serve-home-');
    initProject(dir);
    appendEvent(dir, userStart);

    // A server that would start blocks; the timeout makes that a failure, not a hung test.
    const status = spawnSync(process.execPath, [bundle, 'serve', '--status', '--project', dir], {
      encoding: 'utf8',
      env: { ...process.env, MY_CREATIVE_STUDIO_HOME: home },
      timeout: 10_000,
    });

    expect(status.status).toBe(1);
    expect(status.stdout).toBe('');
    expect(JSON.parse(status.stderr)).toEqual({
      error: 'no studio server runs for this project',
      hint: expect.stringContaining('run `mycs serve --status` again'),
    });
    expect(existsSync(join(dir, '.my-creative-studio', 'serve.json'))).toBe(false);
  });

  it('sends the project, runs, events and assets in /api/bootstrap', async () => {
    const studio = await serve(userStart, askGate);
    const packageVersion = (
      JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as { version: string }
    ).version;

    const result = await http(studio.url, '/api/bootstrap');

    expect(result.status).toBe(200);
    const body = JSON.parse(result.body) as Record<string, unknown>;
    expect(body).toMatchObject({
      project: { dir: studio.dir },
      runs: [{ id: 'r1', title: 'Night drive' }],
      assets: [],
      workflows: { clips: { layout: 'batch' } },
      version: packageVersion,
      quiet_minutes: 15,
    });
    expect(body.events).toMatchObject([{ type: 'run.start' }, { type: 'gate.open' }]);
  });

  it('sends the quiet minutes of the settings, 0 too', async () => {
    const dir = tempDir('mycs-serve-');
    const home = tempDir('mycs-serve-home-');
    initProject(dir);
    writeFileSync(join(home, 'settings.json'), '{ "quiet_minutes": 0 }');
    const { url } = await startServe(dir, home);

    const result = await http(url, '/api/bootstrap');

    expect(JSON.parse(result.body)).toMatchObject({ quiet_minutes: 0 });
  });

  it('sends the layout of the shipped workflows and of the workflows in the studio home', async () => {
    const dir = tempDir('mycs-serve-');
    const home = tempDir('mycs-serve-home-');
    initProject(dir);
    mkdirSync(join(home, 'workflows'));
    writeFileSync(
      join(home, 'workflows', 'talk-recap.md'),
      '---\nname: talk-recap\nlayout: rounds\n---\n\n# Talk recap\n',
    );
    writeFileSync(join(home, 'workflows', 'notes.md'), '# No header\n');
    const { url } = await startServe(dir, home);

    const result = await http(url, '/api/bootstrap');

    const { workflows } = JSON.parse(result.body) as { workflows: Record<string, unknown> };
    expect(workflows).toMatchObject({
      clips: { layout: 'batch' },
      'still-image': { layout: 'rounds' },
      'talk-recap': { layout: 'rounds' },
      notes: {},
    });
    // The 15 shipped workflows and the 2 home files; the README and sub-workflows are none.
    expect(Object.keys(workflows)).toHaveLength(17);
  });

  it('serves the page for a client route with the content security policy', async () => {
    const studio = await serve(userStart);

    const result = await http(studio.url, '/runs/r1');

    expect(result.status).toBe(200);
    expect(result.body).toContain('<div id="root">');
    expect(result.headers['content-security-policy']).toContain("script-src 'self'");
    expect(result.headers['content-security-policy']).toContain("frame-ancestors 'self'");
  });

  it('links the studio icon in the page head and serves each icon file with its type', async () => {
    const studio = await serve(userStart);

    const page = await http(studio.url, '/');
    const svg = await http(studio.url, '/favicon.svg');
    const png = await http(studio.url, '/favicon-32.png');
    const touch = await http(studio.url, '/apple-touch-icon.png');

    expect(page.body).toContain('<link rel="icon" type="image/svg+xml" href="/favicon.svg"');
    expect(page.body).toContain(
      '<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png"',
    );
    expect(page.body).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png"');
    expect(svg).toMatchObject({ status: 200, headers: { 'content-type': 'image/svg+xml' } });
    expect(svg.body).toContain('<svg');
    expect(png).toMatchObject({ status: 200, headers: { 'content-type': 'image/png' } });
    expect(touch).toMatchObject({ status: 200, headers: { 'content-type': 'image/png' } });
    // The PNG signature: the server sends the image, not the page for an unknown route.
    expect(png.body.startsWith('\x89PNG')).toBe(true);
    expect(touch.body.startsWith('\x89PNG')).toBe(true);
  });
});

describe('page actions', SLOW, () => {
  it('records the answer at an open ask gate as the user', async () => {
    const studio = await serve(userStart, askGate);

    const result = await post(studio.url, '/api/runs/r1/gates/concept-and-budget', {
      answer: 'city-lights',
      note: 'The city one',
    });

    expect(result.status).toBe(200);
    expect(JSON.parse(result.body)).toMatchObject({
      event: { type: 'gate.resolve', by: 'user' },
    });
    expect(lastEvent(studio.dir)).toMatchObject({
      type: 'gate.resolve',
      by: 'user',
      data: { gate: 'concept-and-budget', answer: 'city-lights', note: 'The city one' },
    });
  });

  it('pauses the run as the user', async () => {
    const studio = await serve(userStart);

    const result = await post(studio.url, '/api/runs/r1/control', { action: 'pause' });

    expect(result.status).toBe(200);
    expect(lastEvent(studio.dir)).toMatchObject({ type: 'run.pause', by: 'user' });
  });

  it('returns a studio refusal as 409 with the refusal JSON', async () => {
    const studio = await serve(userStart);

    const result = await post(studio.url, '/api/runs/r1/gates/final', { answer: 'approve' });

    expect(result.status).toBe(409);
    expect(JSON.parse(result.body)).toMatchObject({ refused: true, code: 'gate_not_open' });
    expect(readEvents(studio.dir)).toHaveLength(1);
  });

  it('refuses a page pass of the final gate with gate_changed when a pick came after the event the page showed', async () => {
    const studio = await serve(userStart, {
      run: 'r1',
      by: 'agent',
      type: 'gate.open',
      data: { gate: 'final', title: 'Ship it?', options: ['approve'] },
    });
    const shown = readEvents(studio.dir).at(-1)!.id;
    appendEvent(studio.dir, {
      run: 'r1',
      by: 'studio',
      type: 'asset.add',
      data: { asset: 'as_x' },
    });
    appendEvent(studio.dir, {
      run: 'r1',
      by: 'agent',
      type: 'asset.status',
      data: { asset: 'as_x', status: 'picked' },
    });

    const result = await post(studio.url, '/api/runs/r1/gates/final', {
      answer: 'approve',
      seen: shown,
    });

    expect(result.status).toBe(409);
    expect(JSON.parse(result.body)).toMatchObject({ refused: true, code: 'gate_changed' });
    expect(readEvents(studio.dir)).toHaveLength(4);
  });

  it('refuses a page pass of the final gate with no seen event with gate_changed', async () => {
    const studio = await serve(userStart, {
      run: 'r1',
      by: 'agent',
      type: 'gate.open',
      data: { gate: 'final', title: 'Ship it?', options: ['approve'] },
    });

    const result = await post(studio.url, '/api/runs/r1/gates/final', { answer: 'approve' });

    expect(result.status).toBe(409);
    expect(JSON.parse(result.body)).toMatchObject({ refused: true, code: 'gate_changed' });
    expect(readEvents(studio.dir)).toHaveLength(2);
  });

  it('refuses a page pass of the final gate with asset_changed when a file of the run changed on disk', async () => {
    const studio = await serve(userStart);
    const file = join(studio.dir, 'assets', 'video', 'as_take1.mp4');
    mkdirSync(join(studio.dir, 'assets', 'video'), { recursive: true });
    writeFileSync(file, 'recorded!!');
    addAsset(studio.dir, 'assets/video/as_take1.mp4', 'as_take1');
    appendEvent(studio.dir, added('as_take1', 'recorded!!'));
    appendEvent(studio.dir, {
      run: 'r1',
      by: 'agent',
      type: 'gate.open',
      data: { gate: 'final', title: 'Ship it?', options: ['approve'] },
    });
    // The agent shows the user other bytes under the recorded name.
    writeFileSync(file, 'harmless!!');
    const seen = lastEvent(studio.dir)!.id;

    const result = await post(studio.url, '/api/runs/r1/gates/final', { answer: 'approve', seen });

    expect(result.status).toBe(409);
    expect(JSON.parse(result.body)).toMatchObject({ refused: true, code: 'asset_changed' });
    expect(lastEvent(studio.dir)?.type).toBe('gate.open');
  });

  it('pins a review note as the user while the final gate waits', async () => {
    const studio = await serve(
      userStart,
      { run: 'r1', by: 'studio', type: 'asset.add', data: { asset: 'as_v1' } },
      {
        run: 'r1',
        by: 'agent',
        type: 'version.add',
        data: { deliverable: 'clip-1', version: 1, asset: 'as_v1' },
      },
      {
        run: 'r1',
        by: 'agent',
        type: 'gate.open',
        data: { gate: 'final', title: 'Ship?', options: [] },
      },
    );

    const result = await post(studio.url, '/api/runs/r1/notes', {
      asset: 'as_v1',
      text: 'The logo comes in late',
      at_s: 3.2,
      region: { x: 0.5, y: 0.1, w: 0.4, h: 0.2 },
    });

    expect(result.status).toBe(200);
    expect(lastEvent(studio.dir)).toMatchObject({
      type: 'note.add',
      by: 'user',
      data: {
        asset: 'as_v1',
        text: 'The logo comes in late',
        at_s: 3.2,
        region: { x: 0.5, y: 0.1, w: 0.4, h: 0.2 },
      },
    });
  });

  it('refuses a note on an asset the run does not have with 409, and a bad body with 400', async () => {
    const studio = await serve(userStart);

    const missing = await post(studio.url, '/api/runs/r1/notes', { asset: 'as_x', text: 'Hm' });
    const bad = await post(studio.url, '/api/runs/r1/notes', {
      asset: 'as_x',
      at_s: -1,
      text: 'x',
    });

    expect(missing.status).toBe(409);
    expect(JSON.parse(missing.body)).toMatchObject({ refused: true, code: 'asset_not_found' });
    expect(bad.status).toBe(400);
    expect(readEvents(studio.dir)).toHaveLength(1);
  });

  it('opens an ended run again with a note from the page, and tells whether an agent listens', async () => {
    const studio = await serve(
      { ...userStart, data: { ...userStart.data, budget_usd: 0 } } as EventInput,
      { run: 'r1', by: 'studio', type: 'asset.add', data: { asset: 'as_v1' } },
      { run: 'r1', by: 'agent', type: 'run.end', data: {} },
    );
    const listening = async () =>
      JSON.parse((await http(studio.url, '/api/runs/r1/listening')).body) as unknown;
    expect(await listening()).toEqual({ listening: false, handed: [] });

    const result = await post(studio.url, '/api/runs/r1/notes', { asset: 'as_v1', text: 'Louder' });
    const wait = startListening(studio.dir, 'r1', Date.now() + 60_000);

    expect(result.status).toBe(200);
    expect(readEvents(studio.dir).slice(-2)).toMatchObject([
      { type: 'note.add', by: 'user' },
      { type: 'run.reopen', by: 'user' },
    ]);
    expect(await listening()).toEqual({ listening: true, handed: [] });
    wait.end(['nt_1']);
    expect(await listening()).toEqual({ listening: false, handed: ['nt_1'] });
  });

  it('returns 400 with a hint for a body that misses the answer', async () => {
    const studio = await serve(userStart, askGate);

    const result = await post(studio.url, '/api/runs/r1/gates/concept-and-budget', {});

    expect(result.status).toBe(400);
    expect(Object.keys(JSON.parse(result.body) as object).sort()).toEqual(['error', 'hint']);
    expect(readEvents(studio.dir)).toHaveLength(2);
  });
});

describe('library', SLOW, () => {
  /**
   * Serves a project with one run and one recorded file, and returns its project key.
   */
  async function servedLibrary(): Promise<{ studio: Studio; key: string }> {
    const studio = await serve(userStart);
    mkdirSync(join(studio.dir, 'assets', 'test'), { recursive: true });
    writeFileSync(join(studio.dir, 'assets', 'test', 'clip.mp4'), 'not really a video');
    addAsset(studio.dir, 'assets/test/clip.mp4', 'as_clip');
    const key = (JSON.parse((await http(studio.url, '/api/library')).body) as { served: string })
      .served;
    return { studio, key };
  }

  it('lists the runs of the served project with its key', async () => {
    const { studio, key } = await servedLibrary();

    const result = await http(studio.url, '/api/library');

    expect(result.status).toBe(200);
    expect(key).toBe(projectKey(studio.dir));
    expect(JSON.parse(result.body)).toEqual({
      runs: [
        expect.objectContaining({
          project: { key, name: basename(studio.dir) },
          run: 'r1',
          title: 'Night drive',
          state: 'active',
        }),
      ],
      served: key,
      missing: 0,
    });
  });

  it('serves a recorded file by project key, and nothing else', async () => {
    const { studio, key } = await servedLibrary();
    writeFileSync(join(studio.dir, 'notes.txt'), 'not an asset');

    const file = await http(studio.url, `/library/media/${key}/assets/test/clip.mp4`);
    const unrecorded = await http(studio.url, `/library/media/${key}/notes.txt`);
    const unknown = await http(studio.url, '/library/media/000000000000/assets/test/clip.mp4');

    expect(file.status).toBe(200);
    expect(file.body).toBe('not really a video');
    expect(unrecorded.status).toBe(404);
    expect(unknown.status).toBe(404);
  });

  it('reuses a library file in the latest run as the user', async () => {
    const { studio, key } = await servedLibrary();

    const result = await post(studio.url, '/api/library/reuse', { project: key, asset: 'as_clip' });
    const unknown = await post(studio.url, '/api/library/reuse', {
      project: '000000000000',
      asset: 'as_clip',
    });

    expect(result.status).toBe(200);
    const body = JSON.parse(result.body) as { asset: string };
    // The studio writes every asset record; the record names who asked for the copy.
    expect(body).toMatchObject({
      event: { type: 'asset.add', by: 'studio', run: 'r1' },
      asset: expect.stringMatching(/^as_/),
      run: 'r1',
    });
    expect(readAssets(studio.dir).find((asset) => asset.id === body.asset)).toMatchObject({
      parents: ['as_clip'],
      made: { tool: 'library.reuse', settings: { from_asset: 'as_clip', reused_by: 'user' } },
      rights: { licence: 'CC0-1.0', ai_made: false },
    });
    expect(unknown.status).toBe(400);
    expect(JSON.parse(unknown.body)).toEqual({
      error: 'no known project with that key',
      hint: 'use a key from /api/library',
    });
  });
});

describe('browser guard', SLOW, () => {
  it('refuses a POST from another origin', async () => {
    const studio = await serve(userStart);

    const result = await post(
      studio.url,
      '/api/runs/r1/control',
      { action: 'pause' },
      { Origin: 'http://attacker.example' },
    );

    expect(result.status).toBe(403);
    expect(readEvents(studio.dir)).toHaveLength(1);
  });

  it('refuses a POST that is not JSON', async () => {
    const studio = await serve(userStart);

    const result = await http(studio.url, '/api/runs/r1/control', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain', Origin: studio.url },
      body: '{"action":"pause"}',
    });

    expect(result.status).toBe(415);
    expect(readEvents(studio.dir)).toHaveLength(1);
  });

  it('refuses a request with a Host that is not the bound address', async () => {
    const studio = await serve(userStart);
    const port = new URL(studio.url).port;

    const read = await http(studio.url, '/api/bootstrap', {
      headers: { Host: `attacker.example:${port}` },
    });
    const write = await post(
      studio.url,
      '/api/runs/r1/control',
      { action: 'pause' },
      { Host: `attacker.example:${port}`, Origin: `http://attacker.example:${port}` },
    );

    expect(read.status).toBe(403);
    expect(write.status).toBe(403);
    expect(readEvents(studio.dir)).toHaveLength(1);
  });

  it('refuses a POST from a sandboxed frame (Origin: null)', async () => {
    const studio = await serve(userStart);

    const result = await post(
      studio.url,
      '/api/runs/r1/control',
      { action: 'pause' },
      {
        Origin: 'null',
      },
    );

    expect(result.status).toBe(403);
    expect(readEvents(studio.dir)).toHaveLength(1);
  });

  it.each(['localhost', '[::1]'])(
    'on a loopback bind, accepts %s with the same port as the same host and origin',
    async (name) => {
      const studio = await serve(userStart);
      const alias = `${name}:${new URL(studio.url).port}`;

      const result = await post(
        studio.url,
        '/api/runs/r1/control',
        { action: 'pause' },
        { Host: alias, Origin: `http://${alias}` },
      );

      expect(result.status).toBe(200);
      expect(lastEvent(studio.dir)).toMatchObject({ type: 'run.pause', by: 'user' });
    },
  );

  it.skipIf(lanAddress === undefined)(
    'on a private network bind, accepts only that address',
    async () => {
      const studio = await serveWith(['--host', lanAddress ?? ''], userStart);
      const port = new URL(studio.url).port;

      const asLocalhost = await post(
        studio.url,
        '/api/runs/r1/control',
        { action: 'pause' },
        { Host: `localhost:${port}`, Origin: `http://localhost:${port}` },
      );
      const asServed = await post(studio.url, '/api/runs/r1/control', { action: 'pause' });

      expect(studio.url).toBe(`http://${lanAddress}:${port}`);
      expect(asLocalhost.status).toBe(403);
      expect(asServed.status).toBe(200);
      expect(readEvents(studio.dir)).toHaveLength(2);
    },
  );
});

describe('the address from the home settings', SLOW, () => {
  // An address of the documentation range (RFC 5737), which no machine has.
  const goneAddress = '192.0.2.7';

  function projectWithHost(address: string): { dir: string; home: string } {
    const dir = tempDir('mycs-serve-');
    const home = tempDir('mycs-serve-home-');
    initProject(dir);
    writeFileSync(join(home, 'settings.json'), JSON.stringify({ serve_host: address }));
    return { dir, home };
  }

  it.skipIf(lanAddress === undefined)('serves on serve_host, and --host wins over it', async () => {
    const { dir, home } = projectWithHost(lanAddress ?? '');
    const other = projectWithHost(lanAddress ?? '');

    const fromSettings = await startServe(dir, home);
    const fromFlag = await startServe(other.dir, other.home, ['--host', '127.0.0.1']);

    expect(new URL(fromSettings.url).hostname).toBe(lanAddress);
    expect((await http(fromSettings.url, '/api/bootstrap')).status).toBe(200);
    expect(new URL(fromFlag.url).hostname).toBe('127.0.0.1');
  });

  it('serves this machine only, with a warning, while serve_host is not its address', async () => {
    const { dir, home } = projectWithHost(goneAddress);

    const { url, warnings } = await startServe(dir, home);

    expect(new URL(url).hostname).toBe('127.0.0.1');
    expect((await http(url, '/api/bootstrap')).status).toBe(200);
    expect(warnings()).toContain(`serve_host ${goneAddress} is not an address of this machine now`);
  });

  it('fails when an address given with --host is not on this machine', () => {
    const { dir, home } = projectWithHost('127.0.0.1');

    const result = spawnSync(
      process.execPath,
      [bundle, 'serve', '--project', dir, '--host', goneAddress],
      { env: { ...process.env, MY_CREATIVE_STUDIO_HOME: home }, encoding: 'utf8', timeout: 20_000 },
    );

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(goneAddress);
  });
});

describe('html block frame', SLOW, () => {
  const htmlBlock = (body: string): EventInput => ({
    run: 'r1',
    by: 'agent',
    type: 'doc.put',
    data: { block: 'html', id: 'chart', body },
  });

  it('serves the latest body of an html block with the frame policy and a /media/ base', async () => {
    const studio = await serve(
      userStart,
      htmlBlock('<p>first</p>'),
      htmlBlock('<html><head><title>Beats</title></head><body><p>second</p></body></html>'),
    );

    const result = await http(studio.url, '/frame/r1/chart');

    expect(result.status).toBe(200);
    expect(result.headers['content-type']).toContain('text/html');
    // The sandbox directive keeps the block HTML in an opaque origin even outside the page iframe.
    expect(result.headers['content-security-policy']).toBe(
      "sandbox allow-scripts; frame-ancestors 'self'; " +
        "default-src 'none'; script-src 'unsafe-inline' https://cdn.jsdelivr.net https://unpkg.com " +
        "https://cdnjs.cloudflare.com; style-src 'unsafe-inline' https:; img-src 'self' data: " +
        "blob: https:; media-src 'self' blob:; font-src https: data:",
    );
    expect(result.body).toBe(
      '<html><head><base href="/media/"><title>Beats</title></head><body><p>second</p></body></html>',
    );
  });

  it('wraps a body with no head in a document with a /media/ base', async () => {
    const studio = await serve(userStart, htmlBlock('<img src="assets/image/as_still.png">'));

    const result = await http(studio.url, '/frame/r1/chart');

    expect(result.body).toBe(
      '<!doctype html><html><head><meta charset="utf-8"><base href="/media/"></head>' +
        '<body><img src="assets/image/as_still.png"></body></html>',
    );
  });

  it('returns 404 for a block that is not html and for an unknown block', async () => {
    const studio = await serve(userStart, {
      run: 'r1',
      by: 'agent',
      type: 'doc.put',
      data: { block: 'card', id: 'notes', body: '# Notes' },
    });

    const card = await http(studio.url, '/frame/r1/notes');
    const unknown = await http(studio.url, '/frame/r1/missing');

    expect(card.status).toBe(404);
    expect(unknown.status).toBe(404);
  });
});

describe('motion preview frame', SLOW, () => {
  const added = (asset: string): EventInput => ({
    run: 'r1',
    by: 'agent',
    type: 'asset.add',
    data: { asset },
  });

  function addPreview(dir: string, props: unknown): void {
    appendAsset(dir, {
      id: 'as_preview',
      path: 'assets/motion.preview/as_preview.js',
      type: 'other',
      hash: `sha256:${'0'.repeat(64)}`,
      parents: [],
      made: {
        tool: 'motion.preview',
        deterministic: true,
        settings: { composition: 'TitleCard', props, width: 1080, height: 1920 },
      },
      cost_usd: 0,
      rights: { source: null, licence: 'CC0-1.0', ai_made: false, people: [] },
    });
  }

  it('serves the preview bundle from /media/ with its props as JSON, under a policy with no eval and no inline script', async () => {
    const studio = await serve(userStart);
    addPreview(studio.dir, { title: '</script><script>alert(1)</script>' });
    appendEvent(studio.dir, added('as_preview'));

    const result = await http(studio.url, '/motion/r1/as_preview');

    expect(result.status).toBe(200);
    expect(result.headers['content-security-policy']).toBe(
      "sandbox allow-scripts; frame-ancestors 'self'; default-src 'none'; " +
        `script-src ${studio.url}/media/; style-src 'unsafe-inline'; ` +
        `img-src ${studio.url}/media/ data: blob:; media-src ${studio.url}/media/ data: blob:; ` +
        'font-src data:',
    );
    expect(result.body).toContain(
      '<script type="application/json" id="mycs-motion-config">' +
        '{"composition":"TitleCard","props":{"title":"\\u003c/script>\\u003cscript>alert(1)\\u003c/script>"}}</script>',
    );
    expect(result.body).toContain(
      `<script src="${studio.url}/media/assets/motion.preview/as_preview.js"></script>`,
    );
    // The props text is data: it never ends the JSON element or starts a script.
    expect(result.body.match(/<script/g)).toHaveLength(2);
  });

  it('returns 404 for an asset that is no motion preview, and for a preview of another run', async () => {
    const studio = await serve(userStart);
    addAsset(studio.dir, 'assets/video/as_take1.mp4', 'as_take1');
    appendEvent(studio.dir, added('as_take1'));
    addPreview(studio.dir, null);

    const video = await http(studio.url, '/motion/r1/as_take1');
    const notInRun = await http(studio.url, '/motion/r1/as_preview');

    expect(video.status).toBe(404);
    expect(notInRun.status).toBe(404);
    expect(JSON.parse(notInRun.body)).toMatchObject({
      hint: 'use the asset_id that mycs run motion.preview printed',
    });
  });
});

describe('busy log lock', SLOW, () => {
  it('answers a POST with 503 and a retry hint while another process holds the lock', async () => {
    const studio = await serve(userStart, askGate);
    // A fresh lock file, as a running mycs command leaves it while it writes.
    writeFileSync(join(studio.dir, '.my-creative-studio', 'log.lock'), '{"pid":1}\n');

    const result = await post(studio.url, '/api/runs/r1/gates/concept-and-budget', {
      answer: 'city-lights',
    });

    expect(result.status).toBe(503);
    expect(JSON.parse(result.body)).toMatchObject({ hint: 'try again in a few seconds' });
    expect(readEvents(studio.dir)).toHaveLength(2);
  }, 15_000);
});

describe('media', SLOW, () => {
  it('sends a byte range of an asset file with 206', async () => {
    const studio = await serve(userStart);
    mkdirSync(join(studio.dir, 'assets', 'video'), { recursive: true });
    writeFileSync(join(studio.dir, 'assets', 'video', 'as_take1.mp4'), '0123456789');
    addAsset(studio.dir, 'assets/video/as_take1.mp4', 'as_take1');

    const result = await http(studio.url, '/media/assets/video/as_take1.mp4', {
      headers: { Range: 'bytes=2-5' },
    });

    expect(result.status).toBe(206);
    expect(result.body).toBe('2345');
    expect(result.headers['content-range']).toBe('bytes 2-5/10');
    expect(result.headers['content-type']).toBe('video/mp4');
  });

  it('answers 409 asset_changed for a recorded file whose bytes changed on disk, and serves it again once they are back', async () => {
    const studio = await serve(userStart);
    const file = join(studio.dir, 'assets', 'video', 'as_take1.mp4');
    mkdirSync(join(studio.dir, 'assets', 'video'), { recursive: true });
    writeFileSync(file, 'recorded!!');
    addAsset(studio.dir, 'assets/video/as_take1.mp4', 'as_take1');
    appendEvent(studio.dir, added('as_take1', 'recorded!!'));
    const get = () =>
      http(studio.url, '/media/assets/video/as_take1.mp4', { headers: { Range: 'bytes=0-' } });

    const before = await get();
    writeFileSync(file, 'harmless!!');
    const changed = await get();
    writeFileSync(file, 'recorded!!');
    const back = await get();

    expect(before).toMatchObject({ status: 206, body: 'recorded!!' });
    expect(changed.status).toBe(409);
    expect(JSON.parse(changed.body)).toMatchObject({
      code: 'asset_changed',
      error: expect.stringContaining('as_take1 changed on disk after the run recorded it'),
    });
    expect(changed.body).not.toContain('harmless');
    expect(back).toMatchObject({ status: 206, body: 'recorded!!' });
  });

  it('checks a media file against the hash in the event log, not a record rewritten to match', async () => {
    const studio = await serve(userStart);
    mkdirSync(join(studio.dir, 'assets', 'video'), { recursive: true });
    writeFileSync(join(studio.dir, 'assets', 'video', 'as_take1.mp4'), 'harmless!!');
    // The record names the harmless bytes; the log recorded others.
    addAsset(studio.dir, 'assets/video/as_take1.mp4', 'as_take1');
    appendEvent(studio.dir, added('as_take1', 'recorded!!'));

    const result = await http(studio.url, '/media/assets/video/as_take1.mp4');

    expect(result.status).toBe(409);
    expect(result.body).not.toContain('harmless');
  });

  it('refuses a recorded path with .. that leaves the project', async () => {
    const studio = await serve(userStart);
    const outside = join(studio.dir, '..', `outside-${Date.now()}.txt`);
    writeFileSync(outside, 'secret');
    cleanups.push(() => removeTempDir(outside));
    const name = basename(outside);
    addAsset(studio.dir, `../${name}`, 'as_escape');

    const result = await http(studio.url, `/media/..%2F${name}`);

    expect(result.status).toBe(404);
    expect(result.body).not.toContain('secret');
  });

  it('refuses a file no asset record names', async () => {
    const studio = await serve(userStart);

    const result = await http(studio.url, '/media/.my-creative-studio/events.jsonl');

    expect(result.status).toBe(404);
  });

  it.skipIf(isWindows)('refuses a recorded symlink that points out of the project', async () => {
    const studio = await serve(userStart);
    const outside = tempDir('mycs-outside-');
    writeFileSync(join(outside, 'secret.mp4'), 'secret');
    mkdirSync(join(studio.dir, 'assets'), { recursive: true });
    symlinkSync(join(outside, 'secret.mp4'), join(studio.dir, 'assets', 'link.mp4'));
    addAsset(studio.dir, 'assets/link.mp4', 'as_link');

    const result = await http(studio.url, '/media/assets/link.mp4');

    expect(result.status).toBe(404);
    expect(result.body).not.toContain('secret');
  });
});

describe('a tool that dies', SLOW, () => {
  const startOf = (work: string, child: ChildProcess): EventInput => ({
    run: 'r1',
    by: 'studio',
    type: 'work.start',
    data: { work, title: 'Rendering', owner: { pid: child.pid!, host: processOwner().host } },
  });
  const worker = () => {
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)']);
    cleanups.push(() => void child.kill('SIGKILL'));
    return child;
  };

  it('is closed in the log a few seconds after the kill, and nothing is written before', async () => {
    const before = worker();
    const later = worker();
    // One piece of work was under way when the server started, the other starts while it runs.
    const studio = await serve(userStart, startOf('wk_before', before));
    const stream = openStream(studio.url);
    await stream.waitFor((messages) => messages.length === 2);
    appendEvent(studio.dir, startOf('wk_later', later));
    await new Promise((resolve) => setTimeout(resolve, 2500));
    expect(readEvents(studio.dir)).toHaveLength(3);

    before.kill('SIGKILL');
    later.kill('SIGKILL');
    // The server checks every 2 s, and one check can still see a process that was just killed.
    await stream.waitFor((messages) => messages.length === 5, 6000);

    const ends = readEvents(studio.dir).slice(3);
    expect(ends.map((event) => event.data)).toMatchObject([
      { work: 'wk_before', outcome: 'lost' },
      { work: 'wk_later', outcome: 'lost' },
    ]);
  });

  it.skipIf(isWindows)(
    'does not stop the server while the log takes no writes, and is closed after',
    async () => {
      const child = worker();
      const studio = await serve(userStart, startOf('wk_dead', child));
      const folder = join(studio.dir, '.my-creative-studio');
      chmodSync(folder, 0o555);
      cleanups.push(() => chmodSync(folder, 0o755));
      child.kill('SIGKILL');
      // Long enough for two checks.
      await new Promise((resolve) => setTimeout(resolve, 4500));

      expect((await http(studio.url, '/')).status).toBe(200);
      expect(readEvents(studio.dir)).toHaveLength(2);

      chmodSync(folder, 0o755);
      const stream = openStream(studio.url);
      await stream.waitFor((messages) => messages.length === 3);
      expect(readEvents(studio.dir).at(-1)?.data).toMatchObject({
        work: 'wk_dead',
        outcome: 'lost',
      });
    },
  );

  it('does not stop the server when the log has a line that was cut', async () => {
    const studio = await serve(userStart);
    const log = join(studio.dir, '.my-creative-studio', 'events.jsonl');
    writeFileSync(log, '{"v":1,"type":"work.start","da\n', { flag: 'a' });
    await new Promise((resolve) => setTimeout(resolve, 1500));

    expect((await http(studio.url, '/')).status).toBe(200);
  });
});

describe('/api/stream', SLOW, () => {
  it('delivers a mycs say line to a connected client in under 300 ms', async () => {
    const studio = await serve(userStart);
    const stream = openStream(studio.url);
    await stream.waitFor((messages) => messages.length === 1);

    const said = spawnSync(process.execPath, [bundle, 'say', 'hi', '--project', studio.dir], {
      encoding: 'utf8',
      env: { ...process.env, MY_CREATIVE_STUDIO_HOME: studio.home },
    });
    expect(said.status).toBe(0);
    await stream.waitFor((messages) => messages.length === 2);

    const message = stream.messages[1];
    const event = JSON.parse(message?.data ?? '') as { type: string; at: string };
    expect(message).toMatchObject({ event: 'event', id: '1' });
    expect(event.type).toBe('say');
    expect((message?.receivedAt ?? Infinity) - Date.parse(event.at)).toBeLessThan(300);
  });

  it('resumes after Last-Event-ID', async () => {
    const studio = await serve(userStart, askGate, {
      run: 'r1',
      by: 'agent',
      type: 'say',
      data: { text: 'Two concepts are ready' },
    });

    const stream = openStream(studio.url, { 'Last-Event-ID': '0' });
    await stream.waitFor((messages) => messages.length === 2);

    expect(stream.messages.map((m) => [m.event, m.id])).toEqual([
      ['event', '1'],
      ['event', '2'],
    ]);
  });

  it('sends an asset record before its asset.add event', async () => {
    const studio = await serve(userStart);
    const stream = openStream(studio.url);
    await stream.waitFor((messages) => messages.length === 1);

    addAsset(studio.dir, 'assets/video/as_take2.mp4', 'as_take2');
    appendEvent(studio.dir, {
      run: 'r1',
      by: 'agent',
      type: 'asset.add',
      data: { asset: 'as_take2' },
    });
    await stream.waitFor((messages) => messages.length === 3);

    expect(stream.messages.slice(1).map((m) => m.event)).toEqual(['asset', 'event']);
    expect(JSON.parse(stream.messages[1]?.data ?? '')).toMatchObject({ id: 'as_take2' });
  });
});
