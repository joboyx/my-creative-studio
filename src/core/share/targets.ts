import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { resolveKeys } from '../keys.js';
import { killTree } from '../process-tree.js';
import { STUDIO_DIR } from '../project-folder.js';
import { S3_KEY_VARS, S3Client, S3Sink } from './s3.js';

// An optional session token for temporary S3 keys.
const S3_SESSION_VAR = 'AWS_SESSION_TOKEN';
import type { ShareSettings, ShareTarget } from './settings.js';
import { DirSink, type Sink } from './sink.js';
import { type PreparedSnapshot, type PublishResult, publishSnapshot } from './snapshot.js';

/**
 * A share step that cannot go on: a target that is not set up, a missing key, a failed upload.
 * The message says what is wrong, the hint what to do.
 */
export class ShareError extends Error {
  /**
   * What to do next, as one line.
   */
  readonly hint: string;

  /**
   * Makes the error.
   */
  constructor(message: string, hint: string) {
    super(message);
    this.name = 'ShareError';
    this.hint = hint;
  }
}

/**
 * How long a target command may run before it is stopped, in milliseconds.
 */
export const COMMAND_TIMEOUT_MS = 10 * 60_000;

/**
 * One target, set up from the settings: it pushes a snapshot under a share id and removes one.
 */
export interface Publisher {
  /**
   * The target.
   */
  target: ShareTarget;
  /**
   * The web address of a share, or null when the settings give no way to know it.
   */
  url(id: string): string | null;
  /**
   * Where a share lands, for the user: a folder, a bucket key prefix, or the command's folder.
   */
  location(id: string): string;
  /**
   * Pushes a prepared snapshot; `known` lists the files the share already holds.
   */
  push(snapshot: PreparedSnapshot, id: string, known: ReadonlySet<string>): Promise<PublishResult>;
  /**
   * Removes a share. Returns null when it is gone, else why it was kept.
   */
  remove(id: string, files: readonly string[]): Promise<string | null>;
}

/**
 * What a target needs besides its settings.
 */
export interface TargetContext {
  /**
   * The project folder: the command target stages its folder there.
   */
  projectDir: string;
  /**
   * The studio home folder: the working folder of a target command.
   */
  home: string;
  /**
   * The home settings file, named in hints.
   */
  settingsFile: string;
  /**
   * The environment of the mycs process: the first place the S3 keys are looked up.
   */
  env: NodeJS.ProcessEnv;
  /**
   * `keys_command` of the home settings: the second place the S3 keys are looked up.
   */
  keysCommand?: string | undefined;
}

function joinUrl(base: string, id: string, file: string): string {
  return `${base.replace(/\/+$/, '')}/${encodeURIComponent(id)}/${file}`;
}

function needs(field: string, target: ShareTarget, context: TargetContext): ShareError {
  return new ShareError(
    `the ${target} share target needs share.${field}`,
    `set share.${field} in ${context.settingsFile}`,
  );
}

/**
 * Runs a target command from the home settings (`share.command`, `share.prune_command`) through
 * the shell, in the studio home folder (never the project folder, as for hooks), with the share
 * facts in its environment. The command text is never in a message: it can hold a token.
 */
export function runTargetCommand(
  name: string,
  command: string,
  env: Record<string, string>,
  context: TargetContext,
): Promise<void> {
  mkdirSync(context.home, { recursive: true });
  return new Promise((resolve, reject) => {
    const child = spawn(command, {
      shell: true,
      cwd: context.home,
      env: { ...context.env, ...env },
      stdio: ['ignore', 'ignore', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true,
    });
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      if (stderr.length < 300) stderr += chunk;
    });
    const timer = setTimeout(() => killTree(child), COMMAND_TIMEOUT_MS);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(
        new ShareError(
          `share.${name} could not start: ${error.message}`,
          `check share.${name} in ${context.settingsFile}`,
        ),
      );
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve();
        return;
      }
      const why = code === null ? `was stopped by ${signal}` : `exited with code ${code}`;
      const head = stderr.trim().slice(0, 300);
      reject(
        new ShareError(
          `share.${name} ${why}${head === '' ? '' : `: ${head}`}`,
          `run share.${name} from ${context.settingsFile} by hand with MYCS_SHARE_DIR and MYCS_SHARE_ID set, and fix it`,
        ),
      );
    });
  });
}

function dirPublisher(settings: ShareSettings, context: TargetContext): Publisher {
  const root = settings.path;
  if (root === undefined) throw needs('path', 'dir', context);
  return {
    target: 'dir',
    url: (id) => (settings.url === undefined ? null : joinUrl(settings.url, id, 'index.html')),
    location: (id) => join(root, id),
    push: (snapshot, id) => publishSnapshot(snapshot, new DirSink(join(root, id))),
    remove: (id) => {
      rmSync(join(root, id), { recursive: true, force: true });
      return Promise.resolve(null);
    },
  };
}

/**
 * The folder the command target stages a share in, before its command uploads it.
 */
export function commandStage(projectDir: string, id: string): string {
  return join(projectDir, STUDIO_DIR, 'snapshots', `share-${id}`);
}

function commandPublisher(settings: ShareSettings, context: TargetContext): Publisher {
  const command = settings.command;
  if (command === undefined) throw needs('command', 'command', context);
  return {
    target: 'command',
    url: (id) => (settings.url === undefined ? null : joinUrl(settings.url, id, 'index.html')),
    location: (id) => commandStage(context.projectDir, id),
    push: async (snapshot, id) => {
      const stage = commandStage(context.projectDir, id);
      const result = await publishSnapshot(snapshot, new DirSink(stage, true));
      await runTargetCommand(
        'command',
        command,
        { MYCS_SHARE_DIR: stage, MYCS_SHARE_ID: id },
        context,
      );
      return result;
    },
    remove: async (id) => {
      if (settings.prune_command === undefined) {
        return `share.prune_command is not set, so the copy at the target stays; remove it there, or set share.prune_command in ${context.settingsFile}`;
      }
      await runTargetCommand(
        'prune_command',
        settings.prune_command,
        { MYCS_SHARE_ID: id },
        context,
      );
      rmSync(commandStage(context.projectDir, id), { recursive: true, force: true });
      return null;
    },
  };
}

/**
 * The S3 client of the settings, with its keys from the environment.
 */
export function s3Client(settings: ShareSettings, context: TargetContext): S3Client {
  if (settings.endpoint === undefined) throw needs('endpoint', 's3', context);
  if (settings.bucket === undefined) throw needs('bucket', 's3', context);
  // The same lookup as the provider keys: the environment, then keys_command of the home settings.
  const { keys, missing } = resolveKeys(
    S3_KEY_VARS,
    {
      env: context.env,
      keysCommand: context.keysCommand,
      home: context.home,
      settingsFile: context.settingsFile,
    },
    [S3_SESSION_VAR],
  );
  if (missing.length > 0) {
    throw new ShareError(
      `the s3 share target needs the keys in ${missing.join(' and ')}`,
      `set ${S3_KEY_VARS.join(' and ')} in the environment that runs mycs, or have keys_command in ${context.settingsFile} print them; keys never go in a settings file`,
    );
  }
  const session = keys[S3_SESSION_VAR];
  return new S3Client({
    endpoint: settings.endpoint,
    region: settings.region ?? 'us-east-1',
    bucket: settings.bucket,
    pathStyle: settings.path_style ?? true,
    accessKeyId: keys.AWS_ACCESS_KEY_ID!,
    secretAccessKey: keys.AWS_SECRET_ACCESS_KEY!,
    ...(session === undefined ? {} : { sessionToken: session }),
  });
}

/**
 * The key prefix of a share in the bucket.
 */
export function s3Prefix(settings: ShareSettings, id: string): string {
  const prefix = (settings.prefix ?? '').replace(/^\/+|\/+$/g, '');
  return prefix === '' ? id : `${prefix}/${id}`;
}

function s3Publisher(settings: ShareSettings, context: TargetContext): Publisher {
  const client = s3Client(settings, context);
  const sink = (id: string): Sink => new S3Sink(client, s3Prefix(settings, id));
  return {
    target: 's3',
    url: (id) =>
      settings.url === undefined
        ? client.objectUrl(`${s3Prefix(settings, id)}/index.html`).href
        : joinUrl(settings.url, id, 'index.html'),
    location: (id) => `${settings.bucket}/${s3Prefix(settings, id)}/`,
    push: (snapshot, id, known) => publishSnapshot(snapshot, sink(id), known),
    remove: async (id, files) => {
      for (const file of files) await client.delete(`${s3Prefix(settings, id)}/${file}`);
      return null;
    },
  };
}

/**
 * Picks the target (`--target`, else `share.target`) and sets it up from the settings.
 */
export function publisherFor(
  settings: ShareSettings | undefined,
  target: ShareTarget | undefined,
  context: TargetContext,
): Publisher {
  const picked = target ?? settings?.target;
  if (settings === undefined || picked === undefined) {
    throw new ShareError(
      'no share target is set up',
      `set share.target (dir, command or s3) and its fields in ${context.settingsFile}; mycs share doctor checks it`,
    );
  }
  if (picked === 'dir') return dirPublisher(settings, context);
  if (picked === 'command') return commandPublisher(settings, context);
  return s3Publisher(settings, context);
}
