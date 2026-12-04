import { spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { TEST_CERTIFICATE_NOTICE } from '../core/c2pa.js';
import type { AssetRecord } from '../core/schema/asset.js';
import type { LoadedSettings } from '../core/settings/schema.js';
import { ToolFailure } from '../core/tools/contract.js';

/**
 * The file types `c2patool` can label: video, audio and image containers.
 */
const LABELLED = new Set([
  '.mp4',
  '.mov',
  '.m4a',
  '.mp3',
  '.wav',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.avif',
]);

/**
 * The IPTC digital source type of media a trained model made.
 */
export const AI_SOURCE_TYPE =
  'http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia';

/**
 * The user's own signing certificate and key for the labels (the `c2pa_signing` home setting):
 * file paths, never their content.
 */
export type C2paSigning = NonNullable<LoadedSettings['c2pa_signing']>;

/**
 * What became of the C2PA label of a delivered file, recorded in the asset's settings: `applied`
 * with the tool's version and the signer (`own`: the `c2pa_signing` certificate; `test`:
 * c2patool's built-in test certificate, with the notice), or `skipped` with the reason.
 */
export type C2paOutcome =
  | { status: 'applied'; tool: string; signer: 'own' }
  | { status: 'applied'; tool: string; signer: 'test'; notice: string }
  | { status: 'skipped'; reason: string };

/**
 * The C2PA manifest of a delivered file: the studio as the claim generator, the title, and one
 * action: `c2pa.created` with the trained-model source type when a parent was made by a model,
 * else `c2pa.edited`. With `signing`, the manifest names its certificate and key files (and the
 * algorithm and time-stamp authority when set), so c2patool signs with them; without it,
 * c2patool signs with its built-in test certificate.
 */
export function c2paManifest(
  title: string,
  rights: AssetRecord['rights'],
  signing?: C2paSigning,
): Record<string, unknown> {
  const action = rights.ai_made
    ? {
        action: 'c2pa.created',
        digitalSourceType: AI_SOURCE_TYPE,
        softwareAgent: 'my-creative-studio',
      }
    : { action: 'c2pa.edited', softwareAgent: 'my-creative-studio' };
  return {
    claim_generator: 'my-creative-studio',
    title,
    assertions: [{ label: 'c2pa.actions', data: { actions: [action] } }],
    ...(signing === undefined
      ? {}
      : {
          sign_cert: signing.sign_cert,
          private_key: signing.private_key,
          ...(signing.alg === undefined ? {} : { alg: signing.alg }),
          ...(signing.ta_url === undefined ? {} : { ta_url: signing.ta_url }),
        }),
  };
}

/**
 * The `notices` of a delivery for its label outcome: the test certificate notice, or none.
 */
export function c2paNotices(outcome: C2paOutcome | undefined): { notices?: string[] } {
  return outcome?.status === 'applied' && outcome.signer === 'test'
    ? { notices: [outcome.notice] }
    : {};
}

function run(
  command: string,
  args: readonly string[],
): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')));
    child.stderr.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, out }));
  });
}

/**
 * The version line of `c2patool` on PATH, or undefined when it is not installed.
 */
export async function c2patoolVersion(): Promise<string | undefined> {
  try {
    const { code, out } = await run('c2patool', ['--version']);
    return code === 0 ? out.trim().split('\n')[0] : undefined;
  } catch {
    // spawn fails with ENOENT when c2patool is not on PATH: the label is skipped, with the reason.
    return undefined;
  }
}

/**
 * Labels `file` with a C2PA manifest (see `c2paManifest`) when `c2patool` is installed: it signs
 * a copy, with the user's certificate when `signing` is set, else with c2patool's test
 * certificate (the outcome then carries `TEST_CERTIFICATE_NOTICE`), reads the label back, and
 * returns the labelled file. Without `c2patool`, or for a file type it cannot label, it returns
 * the file as it was and the reason. A label that fails, or a certificate or key file that is not
 * there, is a ToolFailure: a delivery never ships with a label it was asked for and did not get.
 * Error messages name the setting and the file paths, never the file content.
 */
export async function labelC2pa(
  file: string,
  dir: string,
  title: string,
  rights: AssetRecord['rights'],
  signing?: C2paSigning,
): Promise<{ file: string; c2pa: C2paOutcome }> {
  if (!LABELLED.has(extname(file).toLowerCase())) {
    return {
      file,
      c2pa: { status: 'skipped', reason: `c2patool does not label ${extname(file)} files` },
    };
  }
  const version = await c2patoolVersion();
  if (version === undefined) {
    return {
      file,
      c2pa: {
        status: 'skipped',
        reason: 'c2patool is not installed (mycs doctor shows how to add it)',
      },
    };
  }
  if (signing !== undefined) {
    const absent = [signing.sign_cert, signing.private_key].filter((path) => !existsSync(path));
    if (absent.length > 0) {
      throw new ToolFailure(
        `c2pa_signing names a file that is not there: ${absent.join(', ')}`,
        'fix sign_cert and private_key under c2pa_signing in the studio home settings.json, or remove c2pa_signing to sign with the test certificate',
      );
    }
  }
  const manifest = join(dir, 'c2pa-manifest.json');
  writeFileSync(manifest, JSON.stringify(c2paManifest(title, rights, signing)));
  const labelled = join(dir, `labelled${extname(file).toLowerCase()}`);
  const signed = await run('c2patool', [
    file,
    '--manifest',
    manifest,
    '--output',
    labelled,
    '--force',
  ]);
  if (signed.code !== 0) {
    throw new ToolFailure(
      `c2patool could not label the file: ${signed.out.trim().split('\n').at(-1) ?? ''}`,
      'check c2patool (c2patool --version); the file was not delivered',
    );
  }
  const read = await run('c2patool', [labelled]);
  if (read.code !== 0 || !read.out.includes('my-creative-studio')) {
    throw new ToolFailure(
      'c2patool labelled the file, but the label does not read back',
      'check c2patool (c2patool --version); the file was not delivered',
    );
  }
  return {
    file: labelled,
    c2pa:
      signing === undefined
        ? { status: 'applied', tool: version, signer: 'test', notice: TEST_CERTIFICATE_NOTICE }
        : { status: 'applied', tool: version, signer: 'own' },
  };
}
