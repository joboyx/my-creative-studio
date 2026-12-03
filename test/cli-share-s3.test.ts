import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { signRequest } from '../src/core/index.js';
import { cliRunner } from './cli/bundle.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

/*
 * The s3 share target against a real S3-compatible store. It runs only when a store is given:
 * MYCS_TEST_S3_ENDPOINT (such as http://127.0.0.1:18333), MYCS_TEST_S3_KEY and
 * MYCS_TEST_S3_SECRET, with keys that may create a bucket, and anonymous reads allowed on the
 * store. The test makes its own bucket.
 */

const endpoint = process.env.MYCS_TEST_S3_ENDPOINT ?? '';
const key = process.env.MYCS_TEST_S3_KEY ?? '';
const secret = process.env.MYCS_TEST_S3_SECRET ?? '';
const SLOW = { timeout: 60_000 };
const EMPTY = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

async function bucketRequest(method: 'PUT', bucket: string): Promise<number> {
  const url = new URL(`${endpoint}/${bucket}`);
  const headers = signRequest(
    { region: 'us-east-1', accessKeyId: key, secretAccessKey: secret },
    { method, url, headers: {}, payloadHash: EMPTY, now: new Date() },
  );
  return (await fetch(url, { method, headers })).status;
}

describe.runIf(endpoint !== '')('mycs share push to an S3-compatible store', () => {
  const bucket = `mycs-test-${randomBytes(4).toString('hex')}`;
  let root: string;
  let project: string;
  let home: string;

  beforeAll(async () => {
    expect(await bucketRequest('PUT', bucket)).toBe(200);
  });

  beforeEach(() => {
    root = makeTempDir('mycs-s3-');
    project = join(root, 'project');
    home = join(root, 'home');
    mkdirSync(home);
    writeFileSync(
      join(home, 'settings.json'),
      JSON.stringify({ share: { target: 's3', endpoint, bucket, prefix: 'shares' } }),
    );
    return () => removeTempDir(root);
  });

  const env = (secretKey = secret) => ({
    AWS_ACCESS_KEY_ID: key,
    AWS_SECRET_ACCESS_KEY: secretKey,
  });
  const cli = cliRunner({ project: () => project, home: () => home, env: () => env() });

  function startRun(): void {
    cli.at(root, 'init', project);
    cli.ok(
      'run',
      'start',
      '--title',
      'S3 clips',
      '--size',
      'quick',
      '--budget',
      '0',
      '--by',
      'user',
    );
    writeFileSync(join(project, 'sources', 'talk.txt'), 'A public-domain talk, as text.');
    cli.ok('asset', 'add', 'sources/talk.txt', '--licence', 'CC0', '--source', 'test');
  }

  it('uploads the snapshot once per file, serves it publicly, and prunes it', SLOW, async () => {
    startRun();

    const first = cli.ok('share', 'push');
    const id = first.share as string;
    const url = `${endpoint}/${bucket}/shares/${id}/index.html`;
    expect(first).toMatchObject({ target: 's3', url, location: `${bucket}/shares/${id}/` });
    const page = await fetch(url);
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toContain('text/html');
    expect(await page.text()).toContain('name="mycs-snapshot"');
    const run = (await (await fetch(url.replace('index.html', 'run.json'))).json()) as {
      events: unknown[];
    };
    expect(run.events.length).toBe(2);

    cli.ok('say', 'A new line');
    expect(cli.ok('share', 'push')).toMatchObject({ share: id, pushed: 2 });

    const file = join(project, '.my-creative-studio', 'shares.json');
    const record = JSON.parse(readFileSync(file, 'utf8')) as { shares: { expires_at: string }[] };
    record.shares[0]!.expires_at = '2020-01-01T00:00:00.000Z';
    writeFileSync(file, JSON.stringify(record));
    expect(cli.ok('share', 'prune')).toEqual({
      pruned: [{ share: id, run: 'r1', target: 's3' }],
      kept: [],
    });
    expect((await fetch(url)).status).toBeGreaterThanOrEqual(400);
  });

  it('checks the store with a round trip in share doctor', SLOW, () => {
    startRun();

    const result = cli.json('share', 'doctor');

    const target = (result.json!.checks as { id: string; ok: boolean; found: string }[])[0]!;
    expect(target).toMatchObject({ id: 'target-s3', ok: true });
    expect(target.found).toContain('fetched');
    expect(target.found).toContain('deleted it');
  });

  it('reports a refused upload with the status, never the key', SLOW, () => {
    startRun();
    const wrong = cliRunner({
      project: () => project,
      home: () => home,
      env: () => env('not-the-secret'),
    });

    const result = wrong.json('share', 'push');

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/answered 403/);
    expect(result.stderr).not.toContain('not-the-secret');
  });
});
