import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readAssets } from '../src/core/index.js';
import { WITH_BUDGET, approveFinal, cliRunner } from './cli/bundle.js';
import { makeSource } from './cli/media.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

/*
 * The C2PA label of delivered files, signed with c2patool's test certificate or with the user's
 * own certificate (`c2pa_signing`). A fake c2patool (test/fixtures/fake-c2patool) stands in for
 * the real one, so no test needs c2patool or a real certificate; it keeps each manifest it is
 * given in a log.
 */

const FAKE_C2PATOOL = fileURLToPath(new URL('fixtures/fake-c2patool', import.meta.url));

const NOTICE =
  'C2PA labels use a test certificate; set c2pa_signing (sign_cert, private_key) in the studio home settings.json to sign with your own';

// The content of the made-up key file: it must never show in a log, a record or the output.
const KEY_TEXT =
  '-----BEGIN PRIVATE KEY-----\nmade-up-key-material-4711\n-----END PRIVATE KEY-----\n';

let project: string;
let home: string;
let keys: string;

beforeEach(() => {
  project = makeTempDir('mycs-c2pa-');
  home = makeTempDir('mycs-home-');
  keys = makeTempDir('mycs-keys-');
});

afterEach(() => {
  removeTempDir(project);
  removeTempDir(home);
  removeTempDir(keys);
});

const log = () => join(keys, 'c2patool.log');

const cli = cliRunner({
  project: () => project,
  home: () => home,
  env: () => ({
    PATH: `${FAKE_C2PATOOL}${delimiter}${process.env['PATH'] ?? ''}`,
    FAKE_C2PATOOL_LOG: log(),
  }),
});

/**
 * The manifests the fake c2patool was given, in order.
 */
function manifests(): Record<string, unknown>[] {
  if (!existsSync(log())) return [];
  return readFileSync(log(), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

/**
 * Starts a quick run with a 3 s source, passes the final gate and delivers it to reels; returns
 * the CLI result.
 */
function deliver() {
  cli.ok('init');
  cli.ok('run', 'start', '--title', 'Label test', '--size', 'quick', ...WITH_BUDGET);
  const path = makeSource(
    project,
    'pattern.mp4',
    3,
    ['testsrc2=duration=3:size=1080x1920:rate=30'],
    '[0:v]null[v]',
  );
  const source = cli.ok('asset', 'add', path, '--licence', 'own', '--source', 'made for the test')[
    'asset_id'
  ] as string;
  approveFinal(cli, source);
  return cli.json(
    ...['run', 'deliver.platform', '--source', source, '--platform', 'reels'],
    ...['--deliverable', 'clip-1'],
  );
}

function c2paOf(asset: unknown): unknown {
  return readAssets(project).find((record) => record.id === asset)?.made.settings?.['c2pa'];
}

// The fake c2patool is a POSIX script found on PATH.
describe.skipIf(process.platform === 'win32')(
  'the C2PA label of a delivery',
  { timeout: 60_000 },
  () => {
    it('says the label uses the test certificate when no c2pa_signing is set', () => {
      const delivered = deliver();

      expect(delivered).toMatchObject({
        status: 0,
        json: { delivered: 'deliver/reels/clip-1.mp4', notices: [NOTICE] },
      });
      expect(c2paOf(delivered.json?.['asset_id'])).toEqual({
        status: 'applied',
        tool: 'c2patool 0.0.0-fake',
        signer: 'test',
        notice: NOTICE,
      });
      expect(manifests()).toHaveLength(1);
      expect(manifests()[0]).not.toHaveProperty('sign_cert');

      cli.ok('end');
      const wrap = readFileSync(join(project, 'wrap', 'r1.md'), 'utf8');
      expect(wrap).toContain(
        `1 delivered file, 0 AI-made. Licences: own (1). Sources: made for the test. ${NOTICE} (1 file).`,
      );
    });

    it("signs with the user's own certificate from the home settings and never logs the key", () => {
      const cert = join(keys, 'cert.pem');
      const key = join(keys, 'key.pem');
      writeFileSync(cert, '-----BEGIN CERTIFICATE-----\nmade-up-cert\n-----END CERTIFICATE-----\n');
      writeFileSync(key, KEY_TEXT);
      writeFileSync(
        join(home, 'settings.json'),
        JSON.stringify({ c2pa_signing: { sign_cert: cert, private_key: key, alg: 'es256' } }),
      );

      const delivered = deliver();

      expect(delivered).toMatchObject({
        status: 0,
        json: { delivered: 'deliver/reels/clip-1.mp4' },
      });
      expect(delivered.json).not.toHaveProperty('notices');
      expect(c2paOf(delivered.json?.['asset_id'])).toEqual({
        status: 'applied',
        tool: 'c2patool 0.0.0-fake',
        signer: 'own',
      });
      expect(manifests()[0]).toMatchObject({ sign_cert: cert, private_key: key, alg: 'es256' });

      cli.ok('end');
      const wrap = readFileSync(join(project, 'wrap', 'r1.md'), 'utf8');
      expect(wrap).not.toContain('test certificate');
      const doctor = cli.json('doctor', '--json');
      const written = [
        delivered.stdout,
        delivered.stderr,
        doctor.stdout,
        wrap,
        readFileSync(join(project, '.my-creative-studio', 'events.jsonl'), 'utf8'),
        readFileSync(join(project, '.my-creative-studio', 'assets.jsonl'), 'utf8'),
      ].join('\n');
      expect(written).not.toContain('made-up-key-material');
    });

    it('refuses to deliver when a c2pa_signing file is not there, and names the path', () => {
      const missing = join(keys, 'gone.pem');
      const cert = join(keys, 'cert.pem');
      writeFileSync(cert, 'made-up-cert');
      writeFileSync(
        join(home, 'settings.json'),
        JSON.stringify({ c2pa_signing: { sign_cert: cert, private_key: missing } }),
      );

      const delivered = deliver();

      expect(delivered.status).toBe(1);
      expect(JSON.parse(delivered.stderr)).toMatchObject({
        error: `c2pa_signing names a file that is not there: ${missing}`,
      });
      expect(existsSync(join(project, 'deliver', 'reels', 'clip-1.mp4'))).toBe(false);
    });

    it('shows the signing certificate in mycs doctor', () => {
      const byId = () => {
        const checks = JSON.parse(cli.text('doctor', '--json').stdout) as {
          id: string;
          status: string;
          found: string;
        }[];
        return checks.find((check) => check.id === 'c2pa-signing');
      };

      const before = byId();
      const cert = join(keys, 'cert.pem');
      const key = join(keys, 'key.pem');
      writeFileSync(cert, 'made-up-cert');
      writeFileSync(key, KEY_TEXT);
      writeFileSync(
        join(home, 'settings.json'),
        JSON.stringify({ c2pa_signing: { sign_cert: cert, private_key: key } }),
      );
      const after = byId();

      expect(before).toMatchObject({ status: 'warn', found: NOTICE });
      expect(after).toMatchObject({ status: 'ok', found: `your own certificate: ${cert}` });
    });
  },
);
