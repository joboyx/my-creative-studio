import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Page, test as base, expect } from '@playwright/test';
import { ENCODER_CACHE_ENV } from './global-setup.js';

/*
 * The page tests replay a recorded clips run (fixtures/clips-run/, made by fixtures/record.mjs)
 * in a temp project, served by the built CLI as a user starts it: `mycs serve`.
 */

const repo = fileURLToPath(new URL('..', import.meta.url));
const recorded = fileURLToPath(new URL('fixtures/clips-run/', import.meta.url));
const LOGS = ['events.jsonl', 'assets.jsonl'] as const;

/**
 * One asset record of the recorded run, as far as the tests read it.
 */
export interface RecordedAsset {
  /**
   * The asset id.
   */
  id: string;
  /**
   * The file path, relative to the project folder.
   */
  path: string;
  /**
   * The media type.
   */
  type: string;
}

/**
 * One event line, as far as the tests read it.
 */
export interface LoggedEvent {
  /**
   * The event id.
   */
  id: string;
  /**
   * When it was written (ISO time).
   */
  at: string;
  /**
   * The run it belongs to.
   */
  run: string;
  /**
   * Who wrote it.
   */
  by: string;
  /**
   * The event type.
   */
  type: string;
  /**
   * The event data.
   */
  data: Record<string, unknown>;
}

function readLines<T>(file: string): T[] {
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as T);
}

/**
 * The asset records of the recorded run.
 */
export const recordedAssets = readLines<RecordedAsset>(join(recorded, 'assets.jsonl'));

/**
 * The events of the recorded run.
 */
export const recordedEvents = readLines<LoggedEvent>(join(recorded, 'events.jsonl'));

/**
 * The served copy of the recorded run, for one test.
 */
export interface Studio {
  /**
   * The URL `mycs serve` printed.
   */
  url: string;
  /**
   * The temp project folder.
   */
  project: string;
  /**
   * Reads the project's event log as it is on disk now.
   */
  events(): LoggedEvent[];
  /**
   * Runs the built CLI in the project, as the agent would, and expects exit 0.
   */
  mycs(...args: string[]): void;
  /**
   * The built CLI, for a command that a test leaves running.
   */
  bin: string;
  /**
   * The folder and the environment that `mycs` runs in.
   */
  shell: { cwd: string; env: NodeJS.ProcessEnv };
  /**
   * Stops `mycs serve` before the test ends, as when the user stops it or it crashes.
   */
  stop(): Promise<void>;
}

/*
 * Small stand-ins for the recorded media files, made with ffmpeg at the paths the asset records
 * name: a test pattern for each video, one frame of it for each image.
 */
function makeMedia(dir: string): void {
  for (const asset of recordedAssets) {
    const file = join(dir, asset.path);
    mkdirSync(dirname(file), { recursive: true });
    const input = ['-f', 'lavfi', '-i', 'testsrc2=size=180x320:rate=15:duration=1'];
    const output =
      asset.type === 'video'
        ? ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', file]
        : asset.type === 'image'
          ? ['-frames:v', '1', file]
          : null;
    if (output === null) continue;
    const result = spawnSync('ffmpeg', ['-v', 'error', '-y', ...input, ...output], {
      encoding: 'utf8',
    });
    if (result.status !== 0) throw new Error(`ffmpeg failed for ${asset.path}: ${result.stderr}`);
  }
}

/*
 * Records the stand-ins as the files of the run: the copied asset records get the hash of the
 * stand-in at their path. The studio shows and ships only the bytes a run recorded, and the
 * recorded run's events carry no hash of their own (it was recorded before `asset.add` held one),
 * so the record's hash is the one the studio checks.
 */
function recordStandIns(project: string): void {
  const records = join(project, '.my-creative-studio', 'assets.jsonl');
  const lines = readLines<RecordedAsset & { hash: string }>(records).map((record) => {
    const bytes = readFileSync(join(project, record.path));
    return JSON.stringify({
      ...record,
      hash: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
    });
  });
  writeFileSync(records, `${lines.join('\n')}\n`);
}

/**
 * Makes a fresh studio home at `home` that holds the encoder cache global setup made with the
 * real encoder tests of this machine, so the `mycs setup` and the encodes of a fixture read it
 * instead of testing the encoders again.
 */
export function freshHome(home: string): void {
  const cache = process.env[ENCODER_CACHE_ENV];
  if (cache === undefined) throw new Error(`${ENCODER_CACHE_ENV} is not set: run playwright test`);
  mkdirSync(join(home, 'cache'), { recursive: true });
  copyFileSync(cache, join(home, 'cache', 'video-encoders.json'));
}

function cli(project: string, home: string, args: string[]): ChildProcess {
  return spawn(join(repo, 'bin', 'mycs'), args, {
    cwd: project,
    env: { ...process.env, MY_CREATIVE_STUDIO_HOME: home },
  });
}

/**
 * Starts `mycs serve` in a project with a studio home, as a user does, and returns its URL and a
 * stop function.
 */
export async function serve(
  project: string,
  home: string,
): Promise<{ url: string; stop: () => Promise<void> }> {
  const child = cli(project, home, ['serve']);
  let out = '';
  let err = '';
  child.stderr?.on('data', (chunk: Buffer) => (err += chunk.toString()));
  const url = await new Promise<string>((done, fail) => {
    child.stdout?.on('data', (chunk: Buffer) => {
      out += chunk.toString();
      const line = out.split('\n')[0];
      if (out.includes('\n') && line !== undefined) done((JSON.parse(line) as { url: string }).url);
    });
    child.once('exit', (code) => fail(new Error(`mycs serve exited ${code}: ${err}`)));
  });
  // One stop for the test and the fixture: a second call waits for the same exit.
  let stopped: Promise<void> | null = null;
  return {
    url,
    stop: () => {
      stopped ??= (async () => {
        const exited = once(child, 'exit');
        child.kill('SIGTERM');
        await exited;
      })();
      return stopped;
    },
  };
}

/*
 * Runs in the page and in each of its frames before their own scripts: a Content Security Policy
 * violation becomes a console error, which fails the test. Browser code goes in as text, because
 * the repo type-checks without the DOM library.
 */
const WATCH_CSP = `document.addEventListener('securitypolicyviolation', (event) => {
  console.error('CSP violation: ' + event.violatedDirective + ' blocked ' + event.blockedURI +
    ' at ' + event.sourceFile + ':' + event.lineNumber + ':' + event.columnNumber);
});`;

/**
 * The page test: Playwright's `test` with a served copy of the recorded run (`studio`) and a
 * page that fails the test on any page error, console error or CSP violation.
 */
export const test = base.extend<{ studio: Studio }, { media: string }>({
  media: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      for (const file of ['dist/mycs.mjs', 'dist/viewer/index.html']) {
        if (!existsSync(join(repo, file))) throw new Error(`${file} is missing: run npm run build`);
      }
      const dir = mkdtempSync(join(tmpdir(), 'mycs-e2e-media-'));
      makeMedia(dir);
      await use(dir);
      rmSync(dir, { recursive: true, force: true });
    },
    { scope: 'worker' },
  ],
  studio: async ({ media }, use) => {
    const root = mkdtempSync(join(tmpdir(), 'mycs-e2e-'));
    const project = join(root, 'project');
    const home = join(root, 'home');
    mkdirSync(join(project, '.my-creative-studio'), { recursive: true });
    mkdirSync(home);
    for (const file of LOGS) {
      copyFileSync(join(recorded, file), join(project, '.my-creative-studio', file));
    }
    cpSync(media, project, { recursive: true });
    recordStandIns(project);
    const server = await serve(project, home);
    const bin = join(repo, 'bin', 'mycs');
    const shell = { cwd: project, env: { ...process.env, MY_CREATIVE_STUDIO_HOME: home } };
    await use({
      url: server.url,
      project,
      bin,
      shell,
      events: () => readLines<LoggedEvent>(join(project, '.my-creative-studio', 'events.jsonl')),
      mycs: (...args) => {
        const result = spawnSync(bin, args, { ...shell, encoding: 'utf8' });
        expect(result.status, `mycs ${args.join(' ')}: ${result.stderr}`).toBe(0);
      },
      stop: server.stop,
    });
    await server.stop();
    rmSync(root, { recursive: true, force: true });
  },
  /*
   * The page depends on the studio, so the server stops only after the page's checks: media that
   * still loads when a test ends must not hit a stopped server.
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  page: async ({ page, studio }, use) => {
    const problems = await watchProblems(page);
    await use(page);
    expect(problems, 'page errors, console errors and CSP violations').toEqual([]);
  },
});

/**
 * Opens a run page under the hood: the stages, the document and media modes, the feed and the
 * details. An address with no view opens on Now.
 */
export async function openHood(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.getByRole('button', { name: 'Under the hood' }).click();
}

/**
 * Collects the page errors, console errors and CSP violations of a page and of each of its
 * frames, from now on. A test expects the returned list to stay empty.
 */
export async function watchProblems(page: Page): Promise<string[]> {
  const problems: string[] = [];
  await page.addInitScript({ content: WATCH_CSP });
  page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console error: ${message.text()}`);
  });
  return problems;
}

export { expect };
