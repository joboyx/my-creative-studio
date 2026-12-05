import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readEvents, readShares } from '../src/core/index.js';
import { BUNDLE, approveFinal, cliRunner } from './cli/bundle.js';
import { SLOW } from './slow.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

/*
 * Snapshots and share links, driven through the built CLI as an agent runs them: `mycs snapshot`,
 * `mycs share push` to a real folder and through a real command, the refusals, pause and resume,
 * prune, doctor, the follower and the quick share on a local address.
 */

const LONG = { timeout: 60_000 };

let root: string;
let project: string;
let home: string;
let publicDir: string;

beforeEach(() => {
  root = makeTempDir('mycs-share-');
  project = join(root, 'project');
  home = join(root, 'home');
  publicDir = join(root, 'public');
});

const children: ChildProcess[] = [];

afterEach(async () => {
  for (const child of children.splice(0)) {
    if (child.exitCode === null) {
      const closed = once(child, 'close');
      child.kill('SIGTERM');
      await closed;
    }
  }
  removeTempDir(root);
});

const cli = cliRunner({ project: () => project, home: () => home });

function settings(share: Record<string, unknown>): void {
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, 'settings.json'), JSON.stringify({ share }));
}

/**
 * A project with a quick run, a text source and one feed line.
 */
function startRun(): void {
  cli.at(root, 'init', project);
  cli.ok(
    'run',
    'start',
    '--title',
    'Talk clips',
    '--size',
    'quick',
    '--budget',
    '0',
    '--by',
    'user',
  );
  writeFileSync(join(project, 'sources', 'talk.txt'), 'A public-domain talk, as text.');
  cli.ok(
    'asset',
    'add',
    'sources/talk.txt',
    '--licence',
    'CC0',
    '--source',
    join(project, 'sources'),
  );
  cli.ok('say', 'The talk is in');
}

/**
 * Adds a take (a still in the slot `cover`) to the run, then writes other bytes under its
 * recorded name, as an agent that shows the user one file and ships another would. Returns the
 * take's record path.
 */
function changeTakeOnDisk(): string {
  writeFileSync(join(project, 'sources', 'cover.png'), 'the recorded still');
  cli.ok('asset', 'add', 'sources/cover.png', '--licence', 'CC0', '--source', 'made here');
  cli.ok(
    'asset',
    'add',
    'sources/cover.png',
    '--licence',
    'CC0',
    '--source',
    'made here',
    '--slot',
    'cover',
  );
  const records = readFileSync(join(project, '.my-creative-studio', 'assets.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as { path: string });
  const take = records.at(-1)!.path;
  writeFileSync(join(project, take), 'other bytes under the recorded name');
  return take;
}

/**
 * Every file under a folder, with its text, so a test can tell that no file under it holds the
 * bytes that were not recorded.
 */
function textsUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => readFileSync(join(entry.parentPath, entry.name), 'utf8'));
}

function runJson(dir: string): { events: { type: string; data: Record<string, unknown> }[] } {
  return JSON.parse(readFileSync(join(dir, 'run.json'), 'utf8')) as ReturnType<typeof runJson>;
}

/*
 * Starts a command that keeps running and resolves with its first JSON line.
 */
async function startLong(...args: string[]): Promise<Record<string, unknown>> {
  return startWith({}, ...args);
}

async function startWith(
  env: Record<string, string>,
  ...args: string[]
): Promise<Record<string, unknown>> {
  const child = spawn(process.execPath, [BUNDLE, ...args], {
    cwd: project,
    env: { ...process.env, MY_CREATIVE_STUDIO_HOME: home, ...env },
  });
  children.push(child);
  let out = '';
  let err = '';
  child.stderr.on('data', (chunk: Buffer) => {
    err += chunk.toString();
    stderrOf.set(child, err);
  });
  return new Promise((resolve, reject) => {
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString();
      if (out.includes('\n')) resolve(JSON.parse(out.split('\n')[0]!) as Record<string, unknown>);
    });
    child.once('close', (code) =>
      reject(new Error(`mycs ${args.join(' ')} exited ${code}: ${err}`)),
    );
  });
}

/*
 * What each long-running command wrote to stderr so far, so a wait that times out shows why.
 */
const stderrOf = new WeakMap<object, string>();

async function until(check: () => boolean, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) {
      const said = children.map((child) => stderrOf.get(child)).filter(Boolean);
      throw new Error(
        `timed out${said.length > 0 ? `; the followers said: ${said.join(' | ')}` : ''}`,
      );
    }
    await new Promise((done) => setTimeout(done, 100));
  }
}

describe('mycs snapshot', SLOW, () => {
  it('writes the page, run.json without internals and the media, and a zip', () => {
    startRun();

    const result = cli.ok('snapshot', '--zip');

    const dir = join(project, '.my-creative-studio', 'snapshots', 'r1');
    expect(result).toMatchObject({ run: 'r1', dir, zip: `${dir}.zip`, media: 0, missing: [] });
    expect(readdirSync(dir).sort()).toEqual([
      'apple-touch-icon.png',
      'assets',
      'favicon-32.png',
      'favicon.svg',
      'index.html',
      'run.json',
    ]);
    const json = runJson(dir);
    expect(json.events.map((event) => event.type)).toEqual(['run.start', 'asset.add', 'say']);
    expect(JSON.stringify(json)).not.toContain(project);
    expect(readFileSync(join(dir, 'index.html'), 'utf8')).toContain('name="mycs-snapshot"');
    expect(existsSync(`${dir}.zip`)).toBe(true);
  });

  it('leaves out a large source unless --include-sources', LONG, () => {
    startRun();
    // A long talk: 32 MB that every follow push would send again.
    writeFileSync(join(project, 'sources', 'talk.mp4'), Buffer.alloc(32 * 1024 * 1024, 1));
    const source = cli.ok(
      'asset',
      'add',
      'sources/talk.mp4',
      '--licence',
      'CC0',
      '--source',
      'test',
    ).asset_id as string;

    const plain = cli.ok('snapshot', '--out', 'plain');
    const full = cli.ok('snapshot', '--out', 'full', '--include-sources');

    expect(plain).toMatchObject({ media: 0, sources_left_out: 2 });
    expect(existsSync(join(project, 'plain', 'media'))).toBe(false);
    const json = JSON.parse(readFileSync(join(project, 'plain', 'run.json'), 'utf8')) as {
      assets: { id: string }[];
      snapshot: { left_out: string[] };
    };
    expect(json.snapshot.left_out).toContain(source);
    expect(json.assets.map((asset) => asset.id)).toContain(source);
    expect(full).toMatchObject({ media: 2, sources_left_out: 0 });
    const files = readdirSync(join(project, 'full', 'media')).map((name) =>
      statSync(join(project, 'full', 'media', name)),
    );
    expect(files.some((file) => file.size === 32 * 1024 * 1024)).toBe(true);
  });

  it('keeps the internals with --include-internals', () => {
    startRun();

    cli.ok('snapshot', '--include-internals', '--out', 'dailies');

    const text = readFileSync(join(project, 'dailies', 'run.json'), 'utf8');
    // As JSON writes it: a Windows path has its backslashes escaped.
    expect(text).toContain(JSON.stringify(project).slice(1, -1));
    expect(text).toContain('"internals":true');
  });

  it('refuses a snapshot that holds a private term and keeps the last good copy', () => {
    startRun();
    settings({ private_terms: ['Zebra Holdings'] });
    cli.ok('snapshot');
    const dir = join(project, '.my-creative-studio', 'snapshots', 'r1');
    const good = readFileSync(join(dir, 'run.json'), 'utf8');
    cli.ok('say', 'A cut for zebra holdings');

    const result = cli.json('snapshot');

    expect(result.status).toBe(3);
    expect(result.json).toMatchObject({ refused: true, code: 'private_term' });
    expect(String(result.json?.message)).toContain('share.private_terms[0] at run.json events[3]');
    expect(result.stdout.toLowerCase()).not.toContain('zebra');
    expect(readFileSync(join(dir, 'run.json'), 'utf8')).toBe(good);
  });

  it('refuses with asset_changed a take whose file changed on disk after the run recorded it', () => {
    startRun();
    const take = changeTakeOnDisk();

    const result = cli.json('snapshot');

    expect(result.status).toBe(3);
    expect(result.json).toMatchObject({ refused: true, code: 'asset_changed' });
    expect(String(result.json?.message)).toContain(`(${take}) changed`);
    const dir = join(project, '.my-creative-studio', 'snapshots', 'r1');
    expect(existsSync(join(dir, 'run.json'))).toBe(false);
    expect(textsUnder(dir)).not.toContain('other bytes under the recorded name');
  });
});

describe('mycs share push', SLOW, () => {
  it(
    'refuses with asset_changed a take whose file changed on disk, and sends none of it',
    LONG,
    () => {
      startRun();
      settings({ target: 'dir', path: publicDir });
      const take = changeTakeOnDisk();

      const result = cli.json('share', 'push');

      expect(result).toMatchObject({ status: 3, json: { refused: true, code: 'asset_changed' } });
      expect(String(result.json?.message)).toContain(`(${take}) changed`);
      expect(textsUnder(publicDir)).not.toContain('other bytes under the recorded name');
      // No run.json names the refused file: the target holds no page of the run.
      const files = readdirSync(publicDir, { recursive: true }).map(String);
      expect(files.filter((file) => file.endsWith('run.json'))).toEqual([]);
    },
  );

  it('pushes to a dir target, sends each file once, and records the link once', LONG, () => {
    startRun();
    settings({ target: 'dir', path: publicDir, url: 'https://shares.example.com/s' });

    const first = cli.ok('share', 'push');
    const second = cli.ok('share', 'push');

    const id = first.share as string;
    expect(first).toMatchObject({
      run: 'r1',
      target: 'dir',
      url: `https://shares.example.com/s/${id}/index.html`,
      location: join(publicDir, id),
      follow: false,
    });
    expect(id).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect(second).toMatchObject({ share: id, pushed: 2 });
    expect(runJson(join(publicDir, id)).events.map((event) => event.type)).toContain('say');
    const pushes = readEvents(project).filter((event) => event.type === 'share.push');
    expect(pushes.map((event) => event.data)).toEqual([
      { target: 'dir', url: `https://shares.example.com/s/${id}/index.html` },
    ]);
    const [share] = readShares(project);
    expect(Date.parse(share!.expires_at) - Date.parse(share!.created_at)).toBe(30 * 86_400_000);
  });

  it('runs a command target with the snapshot folder and the share id', LONG, () => {
    startRun();
    const script = join(root, 'upload.mjs');
    writeFileSync(
      script,
      "import { cpSync } from 'node:fs';\n" +
        'cpSync(process.env.MYCS_SHARE_DIR, `${process.env.UPLOAD_TO}/${process.env.MYCS_SHARE_ID}`, { recursive: true });\n',
    );
    settings({ target: 'command', command: `"${process.execPath}" "${script}"` });
    const upload = cliRunner({
      project: () => project,
      home: () => home,
      env: () => ({ UPLOAD_TO: publicDir }),
    });

    const result = upload.ok('share', 'push');

    expect(runJson(join(publicDir, result.share as string)).events.length).toBe(3);
  });

  it('reports a failed command target with its exit code, not its text', LONG, () => {
    startRun();
    settings({ target: 'command', command: `"${process.execPath}" -e "process.exit(4)"` });

    const result = cli.json('share', 'push');

    expect(result.status).toBe(1);
    const error = JSON.parse(result.stderr) as { error: string; hint: string };
    expect(error.error).toBe('share.command exited with code 4');
    expect(error.hint).toContain('MYCS_SHARE_DIR');
  });

  it('fails with the set-up step when no target is set up', () => {
    startRun();

    const result = cli.json('share', 'push');

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr)).toMatchObject({ error: 'no share target is set up' });
  });

  it('fails when the s3 keys are not in the environment, naming the variables only', () => {
    startRun();
    settings({ target: 's3', endpoint: 'http://127.0.0.1:9', bucket: 'shares' });
    const bare = cliRunner({
      project: () => project,
      home: () => home,
      env: () => ({ AWS_ACCESS_KEY_ID: '', AWS_SECRET_ACCESS_KEY: '' }),
    });

    const result = bare.json('share', 'push');

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr)).toMatchObject({
      error: 'the s3 share target needs the keys in AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY',
    });
  });

  it('signs with the s3 keys that keys_command of the home settings prints', LONG, async () => {
    startRun();
    // An S3-compatible endpoint that takes every upload and records which key signed it.
    const signers = new Set<string>();
    const server = createServer((req, res) => {
      const credential = /Credential=([^/]+)\//.exec(req.headers.authorization ?? '');
      if (credential !== null) signers.add(credential[1]!);
      req.resume();
      req.on('end', () => res.writeHead(200).end());
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const port = (server.address() as AddressInfo).port;
    const script = join(root, 'keys.mjs');
    writeFileSync(
      script,
      "console.log('AWS_ACCESS_KEY_ID=KEYFROMCOMMAND\\nAWS_SECRET_ACCESS_KEY=secret-from-command');\n",
    );
    mkdirSync(home, { recursive: true });
    writeFileSync(
      join(home, 'settings.json'),
      JSON.stringify({
        keys_command: `"${process.execPath}" "${script}"`,
        share: { target: 's3', endpoint: `http://127.0.0.1:${port}`, bucket: 'shares' },
      }),
    );

    try {
      const result = await startWith(
        { AWS_ACCESS_KEY_ID: '', AWS_SECRET_ACCESS_KEY: '' },
        ...['share', 'push'],
      );

      expect(result).toMatchObject({ target: 's3' });
      expect([...signers]).toEqual(['KEYFROMCOMMAND']);
    } finally {
      server.close();
    }
  });

  it('never runs a keys_command from the project settings', () => {
    startRun();
    settings({ target: 's3', endpoint: 'http://127.0.0.1:9', bucket: 'shares' });
    const ran = join(root, 'ran.txt');
    const script = join(root, 'keys.mjs');
    writeFileSync(
      script,
      `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(ran)}, 'ran');\n` +
        "console.log('AWS_ACCESS_KEY_ID=a\\nAWS_SECRET_ACCESS_KEY=b');\n",
    );
    writeFileSync(
      join(project, '.my-creative-studio', 'settings.json'),
      JSON.stringify({ keys_command: `"${process.execPath}" "${script}"` }),
    );
    const bare = cliRunner({
      project: () => project,
      home: () => home,
      env: () => ({ AWS_ACCESS_KEY_ID: '', AWS_SECRET_ACCESS_KEY: '' }),
    });

    const result = bare.json('share', 'push');

    expect(result.status).toBe(1);
    // The settings loader warns about the ignored project key first; the error is the last line.
    const lines = result.stderr.trim().split('\n');
    expect(JSON.parse(lines[0]!)).toMatchObject({
      warning: expect.stringContaining('"keys_command" is read only from the home settings'),
    });
    expect(JSON.parse(lines.at(-1)!)).toMatchObject({
      error: 'the s3 share target needs the keys in AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY',
    });
    expect(existsSync(ran)).toBe(false);
  });

  it('refuses a push that holds a private term and keeps the target copy', LONG, () => {
    startRun();
    settings({ target: 'dir', path: publicDir, private_terms: ['zebra'] });
    const id = cli.ok('share', 'push').share as string;
    const good = readFileSync(join(publicDir, id, 'run.json'), 'utf8');
    cli.ok('say', 'Zebra notes');

    const result = cli.json('share', 'push');

    expect(result).toMatchObject({ status: 3, json: { code: 'private_term' } });
    expect(readFileSync(join(publicDir, id, 'run.json'), 'utf8')).toBe(good);
  });
});

describe('mycs share pause, resume, prune and doctor', SLOW, () => {
  it('holds a paused share until resume', LONG, () => {
    startRun();
    settings({ target: 'dir', path: publicDir });
    const id = cli.ok('share', 'push').share as string;

    expect(cli.ok('share', 'pause')).toEqual({ run: 'r1', paused: true, shares: [id] });
    expect(cli.json('share', 'push')).toMatchObject({ status: 3, json: { code: 'share_paused' } });
    expect(cli.ok('share', 'resume')).toEqual({ run: 'r1', paused: false, shares: [id] });
    expect(cli.ok('share', 'push')).toMatchObject({ share: id });
  });

  it('fails to pause a run with no share link', () => {
    startRun();

    const result = cli.json('share', 'pause');

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr)).toMatchObject({ hint: 'run mycs share push first' });
  });

  it('removes expired links and keeps the others', LONG, () => {
    startRun();
    settings({ target: 'dir', path: publicDir });
    const id = cli.ok('share', 'push').share as string;
    expect(cli.ok('share', 'prune')).toEqual({ pruned: [], kept: [] });
    // The link's 30 days have passed.
    const file = join(project, '.my-creative-studio', 'shares.json');
    const record = JSON.parse(readFileSync(file, 'utf8')) as { shares: { expires_at: string }[] };
    record.shares[0]!.expires_at = '2020-01-01T00:00:00.000Z';
    writeFileSync(file, JSON.stringify(record));

    const result = cli.ok('share', 'prune');

    expect(result).toEqual({ pruned: [{ share: id, run: 'r1', target: 'dir' }], kept: [] });
    expect(existsSync(join(publicDir, id))).toBe(false);
    expect(readShares(project)).toEqual([]);
  });

  it('checks a dir target with a round trip and deletes the test file', LONG, () => {
    startRun();
    settings({ target: 'dir', path: publicDir });

    const result = cli.json('share', 'doctor');

    expect(result.json).toMatchObject({ ok: true });
    const checks = result.json!.checks as { id: string; ok: boolean; found: string }[];
    expect(checks[0]).toMatchObject({ id: 'target-dir', ok: true });
    expect(checks[0]!.found).toContain('deleted it');
    expect(checks.map((check) => check.id)).toEqual([
      'target-dir',
      'private-terms',
      'tunnel-cloudflared',
      'tunnel-tailscale',
    ]);
    expect(readdirSync(publicDir)).toEqual([]);
  });

  it('fails the target check when no target is set up', () => {
    startRun();

    const result = cli.json('share', 'doctor');

    expect((result.json!.checks as { id: string; ok: boolean }[])[0]).toEqual({
      id: 'target',
      ok: false,
      found: 'no share target is set up',
      fix: expect.stringContaining('share.target') as unknown,
    });
  });
});

describe('a followed share', SLOW, () => {
  it('pushes an urgent change at once and stops after the run ends', LONG, async () => {
    startRun();
    settings({ target: 'dir', path: publicDir });

    const first = await startLong('share', 'push', '--follow');
    const dir = join(publicDir, first.share as string);
    expect(first).toMatchObject({ follow: true });
    const follower = children.at(-1)!;
    cli.ok('stage', 'W1');

    await until(() => runJson(dir).events.some((event) => event.type === 'stage.enter'));
    approveFinal(cli);
    cli.ok('end');
    await until(() => follower.exitCode !== null);

    expect(follower.exitCode).toBe(0);
    expect(runJson(dir).events.at(-1)?.type).toBe('run.end');
  });

  it('holds a change while paused and pushes it on resume', LONG, async () => {
    startRun();
    settings({ target: 'dir', path: publicDir });
    const first = await startLong('share', 'push', '--follow');
    const dir = join(publicDir, first.share as string);
    cli.ok('share', 'pause');
    cli.ok('stage', 'W1');

    await new Promise((done) => setTimeout(done, 2500));
    expect(runJson(dir).events.some((event) => event.type === 'stage.enter')).toBe(false);
    cli.ok('share', 'resume');

    await until(() => runJson(dir).events.some((event) => event.type === 'stage.enter'));
  });
});

describe('mycs share quick', SLOW, () => {
  it('serves the snapshot read-only on a local address and follows the run', LONG, async () => {
    startRun();

    const started = await startLong('share', 'quick', '--tunnel', 'none');

    expect(started).toMatchObject({ run: 'r1', tunnel: 'none' });
    const url = started.url as string;
    const page = await fetch(url);
    expect(page.status).toBe(200);
    expect(page.headers.get('content-security-policy')).toContain("frame-ancestors 'self'");
    expect(await page.text()).toContain('name="mycs-snapshot"');
    expect((await fetch(`${url}run.json`, { method: 'POST', body: '{}' })).status).toBe(405);
    expect((await fetch(`${url}../.my-creative-studio/events.jsonl`)).status).toBe(404);
    cli.ok('stage', 'W1');
    await until(() => {
      const json = runJson(join(project, '.my-creative-studio', 'snapshots', 'quick-r1'));
      return json.events.some((event) => event.type === 'stage.enter');
    });
    const served = (await (await fetch(`${url}run.json`)).json()) as ReturnType<typeof runJson>;
    expect(served.events.at(-1)?.type).toBe('stage.enter');
  });

  /*
   * A tunnel launcher can be a shell script that starts the real tunnel as its child (as the
   * macOS `tailscale` command does). Stopping the quick share must end that child too, so the
   * link closes, and the open page's connections must not keep the command alive.
   */
  it.skipIf(process.platform === 'win32')(
    'stops the tunnel behind a launcher script and exits 0 on SIGTERM',
    LONG,
    async () => {
      startRun();
      const bin = join(root, 'bin');
      mkdirSync(bin);
      const pidFile = join(root, 'tunnel.pid');
      writeFileSync(
        join(bin, 'tunnel.mjs'),
        "import { writeFileSync } from 'node:fs';\n" +
          'writeFileSync(process.env.TUNNEL_PID_FILE, String(process.pid));\n' +
          "console.log('ready at https://quick-test.trycloudflare.com');\n" +
          'setInterval(() => {}, 1000);\n',
      );
      writeFileSync(
        join(bin, 'cloudflared'),
        `#!/bin/sh\n"${process.execPath}" "${join(bin, 'tunnel.mjs')}" "$@"\n`,
        { mode: 0o755 },
      );

      const started = await startWith(
        { PATH: `${bin}:${process.env.PATH ?? ''}`, TUNNEL_PID_FILE: pidFile },
        ...['share', 'quick', '--tunnel', 'cloudflared'],
      );

      expect(started).toMatchObject({ url: 'https://quick-test.trycloudflare.com/' });
      const tunnelPid = Number(readFileSync(pidFile, 'utf8'));
      expect((await fetch(`${started.local as string}run.json`)).status).toBe(200);
      const quick = children.at(-1)!;
      const closed = once(quick, 'close');
      quick.kill('SIGTERM');
      const [code] = (await closed) as [number | null];
      expect(code).toBe(0);
      await until(() => !alive(tunnelPid));
    },
  );
});

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
