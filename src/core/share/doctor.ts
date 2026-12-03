import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ShareSettings, ShareTarget } from './settings.js';
import { DirSink } from './sink.js';
import {
  ShareError,
  type TargetContext,
  publisherFor,
  runTargetCommand,
  s3Client,
  s3Prefix,
} from './targets.js';

/**
 * One line of `mycs share doctor`.
 */
export interface ShareCheck {
  /**
   * The check id.
   */
  id: string;
  /**
   * True when it works.
   */
  ok: boolean;
  /**
   * What was found.
   */
  found: string;
  /**
   * The step that fixes it, or null.
   */
  fix: string | null;
}

const DOCTOR_FILE = 'mycs-doctor.txt';

async function fetchText(url: string): Promise<string> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(15_000),
    headers: { 'cache-control': 'no-cache' },
  });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.text();
}

/*
 * Fetches the test file at its public address and compares it; a target with no `url` cannot be
 * fetched, which the check says.
 */
async function fetchBack(url: string | null, body: string): Promise<string> {
  if (url === null) return 'not fetched: share.url is not set, so the public address is not known';
  const text = await fetchText(url);
  if (text !== body) throw new Error(`${url} answered with other content`);
  return `fetched ${url}`;
}

/**
 * Uploads a test file to the target, fetches it from its public address, then deletes it.
 */
async function probeTarget(
  settings: ShareSettings,
  target: ShareTarget,
  context: TargetContext,
): Promise<ShareCheck> {
  const id = `doctor-${randomBytes(6).toString('hex')}`;
  const body = `mycs share doctor ${id}\n`;
  const publicUrl = (base: string | undefined) =>
    base === undefined ? null : `${base.replace(/\/+$/, '')}/${id}/${DOCTOR_FILE}`;
  try {
    publisherFor(settings, target, context);
    const steps: string[] = [];
    if (target === 'dir') {
      const folder = join(settings.path!, id);
      try {
        await new DirSink(folder).put(DOCTOR_FILE, { data: body });
        steps.push(`wrote ${join(folder, DOCTOR_FILE)}`);
        if (readFileSync(join(folder, DOCTOR_FILE), 'utf8') !== body) {
          throw new Error('read back other content');
        }
        steps.push(await fetchBack(publicUrl(settings.url), body));
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
      steps.push('deleted it');
    } else if (target === 'command') {
      const stage = mkdtempSync(join(tmpdir(), 'mycs-doctor-'));
      try {
        writeFileSync(join(stage, DOCTOR_FILE), body);
        await runTargetCommand(
          'command',
          settings.command!,
          { MYCS_SHARE_DIR: stage, MYCS_SHARE_ID: id },
          context,
        );
        steps.push('ran share.command');
        steps.push(await fetchBack(publicUrl(settings.url), body));
        if (settings.prune_command === undefined) {
          steps.push(
            `the test file stays at the target (${id}/${DOCTOR_FILE}): share.prune_command is not set`,
          );
        } else {
          await runTargetCommand(
            'prune_command',
            settings.prune_command,
            { MYCS_SHARE_ID: id },
            context,
          );
          steps.push('ran share.prune_command');
        }
      } finally {
        rmSync(stage, { recursive: true, force: true });
      }
    } else {
      const client = s3Client(settings, context);
      const key = `${s3Prefix(settings, id)}/${DOCTOR_FILE}`;
      await client.put(key, { data: body }, { 'content-type': 'text/plain; charset=utf-8' });
      steps.push(`uploaded ${settings.bucket}/${key}`);
      try {
        steps.push(
          await fetchBack(publicUrl(settings.url) ?? client.objectUrl(key).href, body).catch(
            (error: unknown) => {
              throw new Error(
                `${(error as Error).message}; the bucket or its public address does not serve files to everyone`,
              );
            },
          ),
        );
      } finally {
        await client.delete(key);
      }
      steps.push('deleted it');
    }
    return { id: `target-${target}`, ok: true, found: steps.join('; '), fix: null };
  } catch (error) {
    const fix =
      error instanceof ShareError
        ? error.hint
        : `check the ${target} settings in ${context.settingsFile} and that the target is reachable`;
    return { id: `target-${target}`, ok: false, found: (error as Error).message, fix };
  }
}

/**
 * What `shareDoctor` needs.
 */
export interface ShareDoctorOptions {
  /**
   * The share settings, from the home settings.
   */
  settings: ShareSettings | undefined;
  /**
   * The target to check (`--target`, else `share.target`).
   */
  target: ShareTarget | undefined;
  /**
   * The target context.
   */
  context: TargetContext;
  /**
   * The tunnel tools: the version of each, or null when missing, with its install step.
   */
  tunnels: { id: string; version: string | null; fix: string }[];
}

/**
 * Checks sharing on this machine: the target round trip (upload, public fetch, delete), the
 * private-term list (its size only), and the tunnels for a quick share. `ok` is false when the
 * target check fails, or when no target is set up and no tunnel is installed.
 */
export async function shareDoctor(
  options: ShareDoctorOptions,
): Promise<{ ok: boolean; checks: ShareCheck[] }> {
  const { settings, context } = options;
  const target = options.target ?? settings?.target;
  const checks: ShareCheck[] = [];
  checks.push(
    target === undefined || settings === undefined
      ? {
          id: 'target',
          ok: false,
          found: 'no share target is set up',
          fix: `set share.target (dir, command or s3) and its fields in ${context.settingsFile}`,
        }
      : await probeTarget(settings, target, context),
  );
  const terms = settings?.private_terms?.length ?? 0;
  checks.push({
    id: 'private-terms',
    ok: true,
    found: terms === 0 ? 'none set: every push goes out unchecked' : `${terms} set`,
    fix:
      terms === 0
        ? `list words that must never leave the machine in share.private_terms in ${context.settingsFile}`
        : null,
  });
  for (const tunnel of options.tunnels) {
    checks.push({
      id: `tunnel-${tunnel.id}`,
      ok: tunnel.version !== null,
      found: tunnel.version ?? 'not installed',
      fix: tunnel.version === null ? tunnel.fix : null,
    });
  }
  const anyTunnel = options.tunnels.some((tunnel) => tunnel.version !== null);
  const targetCheck = checks[0]!;
  const ok = targetCheck.ok || (target === undefined && anyTunnel);
  return { ok, checks };
}
