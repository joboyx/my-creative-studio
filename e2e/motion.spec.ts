import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test as base } from '@playwright/test';
import {
  type LoggedEvent,
  expect,
  openHood,
  freshHome,
  serve,
  test as clips,
  watchProblems,
} from './studio.js';

/*
 * The live motion preview in the review room: a motion run made with the built CLI, as an agent
 * makes one (mycs motion init, then motion.preview), served by mycs serve. The motion cache is
 * the repo's own node_modules, which holds the Remotion Player and esbuild as dev dependencies,
 * so the test needs no install and makes no render.
 */

const repo = fileURLToPath(new URL('..', import.meta.url));

/**
 * A served motion run: title-card v1 is a live preview of the scaffold's 3 s title card.
 */
interface MotionRun {
  url: string;
  project: string;
  preview: string;
  env: NodeJS.ProcessEnv;
  events: () => LoggedEvent[];
  mycs: (...args: string[]) => Record<string, unknown>;
}

const test = base.extend<{ motion: MotionRun; problems: string[] }>({
  // eslint-disable-next-line no-empty-pattern
  motion: async ({}, use) => {
    const root = mkdtempSync(join(tmpdir(), 'mycs-e2e-motion-'));
    const home = join(root, 'home');
    const project = join(root, 'project');
    freshHome(home);
    mkdirSync(project);
    const env = { ...process.env, MY_CREATIVE_STUDIO_HOME: home, MYCS_REMOTION_DIR: repo };
    const mycs = (...args: string[]) => {
      const result = spawnSync(join(repo, 'bin', 'mycs'), args, {
        cwd: project,
        env,
        encoding: 'utf8',
      });
      expect(result.status, `mycs ${args.join(' ')}: ${result.stderr}`).toBe(0);
      return result.stdout.trim() === ''
        ? {}
        : (JSON.parse(result.stdout.trim().split('\n').at(-1)!) as Record<string, unknown>);
    };
    mycs('setup', '--yes', '--json');
    mycs('init');
    mycs('motion', 'init', 'title-card');
    mycs(
      'run',
      'start',
      '--title',
      'Title card',
      '--size',
      'standard',
      '--budget',
      '5',
      '--by',
      'user',
    );
    mycs('stage', 'W5');
    const preview = mycs(
      ...['run', 'motion.preview', '--code', 'work/motion/title-card'],
      ...['--composition', 'TitleCard', '--deliverable', 'title-card'],
      ...['--props', 'work/motion/title-card/props.json'],
    );
    const server = await serve(project, home);
    await use({
      url: server.url,
      project,
      preview: String(preview['asset_id']),
      env,
      events: () =>
        readFileSync(join(project, '.my-creative-studio', 'events.jsonl'), 'utf8')
          .split('\n')
          .filter((line) => line !== '')
          .map((line) => JSON.parse(line) as LoggedEvent),
      mycs,
    });
    await server.stop();
    rmSync(root, { recursive: true, force: true });
  },
  problems: async ({ page }, use) => {
    const problems = await watchProblems(page);
    await use(problems);
    expect(problems, 'page errors, console errors and CSP violations').toEqual([]);
  },
});

/*
 * The motion fixture runs mycs motion init and bundles the preview with esbuild: up to 5.4 s per
 * test on a laptop. The macOS CI runner ran the page tests about 6 times slower (6.8 min against
 * 1.2 min), and one setup there passed the 30 s default, so these tests get three times as long.
 */
test.slow();

test('a motion preview plays live in the review room and takes a note pinned on it', async ({
  page,
  motion,
  problems,
}) => {
  expect(problems).toEqual([]);
  await openHood(page, motion.url);
  const room = page.getByTestId('review-room');
  await expect(room).toContainText('title-card v1 · live preview, not rendered');
  const frame = room.getByTestId('motion-preview');
  await expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
  await expect(frame).toHaveAttribute('src', `/motion/r1/${motion.preview}`);
  // The frame reports ready with the composition length: 90 frames at 30 fps.
  const clock = room.locator('.rv-clock');
  await expect(clock).toHaveText('0:00.0 / 0:03.0');
  // The Remotion Player draws the title inside the frame.
  await expect(page.frameLocator('[data-testid="motion-preview"]').locator('body')).toContainText(
    'Three famous mistakes',
  );

  // Play: the frame posts its frames back, so the page clock moves.
  await room.getByRole('button', { name: 'Play' }).click();
  await expect(clock).not.toHaveText(/^0:00\.0 \//);
  await room.getByRole('button', { name: 'Pause' }).click();

  // Seek on the timeline to the middle, then tap the preview to pin a note there.
  const timeline = room.getByTestId('review-timeline');
  const box = (await timeline.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(clock).toHaveText(/^0:01\.[45] \//);
  await room.getByTestId('review-hit').click();
  const form = room.getByTestId('note-form');
  await expect(form).toContainText(/at 0:01\.[45]/);
  await form.getByLabel('Note for the agent').fill('Hold the title a beat longer');
  await form.getByRole('button', { name: 'Pin note' }).click();
  await expect(room.getByTestId('review-notes')).toContainText('Hold the title a beat longer');
  await expect(room.getByTestId('pin-1')).toBeVisible();

  const note = motion.events().find((event) => event.type === 'note.add')!;
  expect(note.by).toBe('user');
  expect(note.data['asset']).toBe(motion.preview);
  expect(note.data['at_s']).toBeGreaterThanOrEqual(1.4);
  expect(note.data['at_s']).toBeLessThanOrEqual(1.6);
});

test('the preview frame runs under a policy with no eval, no inline script and no requests out', async ({
  page,
  motion,
}) => {
  const response = await page.request.get(`${motion.url}/motion/r1/${motion.preview}`);
  expect(response.status()).toBe(200);
  const policy = response.headers()['content-security-policy']!;
  expect(policy).toContain('sandbox allow-scripts');
  expect(policy).toContain("default-src 'none'");
  expect(policy).toContain(`script-src ${motion.url}/media/;`);
  expect(policy).not.toContain('unsafe-eval');
  expect(policy).not.toMatch(/script-src[^;]*unsafe-inline/);
  expect(policy).not.toContain('connect-src');
  // Any other asset is no motion preview.
  const missing = await page.request.get(`${motion.url}/motion/r1/as_01JD0000000000000000000000`);
  expect(missing.status()).toBe(404);
});

test('a static snapshot shows the render of a motion preview instead of the live player', async ({
  page,
  motion,
  problems,
}) => {
  // A render stands in as v2: a short test video recorded as the next version. It is brought in
  // as a source (a real render needs the full Remotion cache), so the share includes sources.
  const file = join(motion.project, 'sources', 'render.mp4');
  const made = spawnSync('ffmpeg', [
    ...['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=180x320:rate=30:duration=3'],
    ...['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', file],
  ]);
  expect(made.status).toBe(0);
  const render = motion.mycs(
    'asset',
    'add',
    'sources/render.mp4',
    '--licence',
    'own',
    '--source',
    'test',
  );
  motion.mycs('version', 'add', 'title-card', '--asset', String(render['asset_id']));
  // The user shares the run: a snapshot served from this computer, with no studio server.
  const share = await quickShare(motion);
  const failed: string[] = [];
  page.on('response', (response) => {
    if (response.status() >= 400) failed.push(`${response.status()} ${response.url()}`);
  });
  try {
    await openHood(page, share.url);
    const room = page.getByTestId('review-room');
    await room.getByRole('group', { name: 'Version' }).getByRole('button', { name: 'v1' }).click();
    await expect(room.getByTestId('motion-preview')).toHaveCount(0);
    const video = room.getByTestId('review-player').locator('video');
    await expect(video).toBeVisible();
    await expect
      .poll(() => video.evaluate((element) => (element as { readyState: number }).readyState))
      .toBeGreaterThan(0);
    await expect(room).toContainText('This snapshot shows the render of this preview, v2.');
    // The preview bundle is not in the snapshot, and the page never asks for it.
    const left = await page.request.get(`${share.url}/run.json`);
    const run = (await left.json()) as { snapshot: { left_out: string[] } };
    expect(run.snapshot.left_out).toContain(motion.preview);
  } finally {
    share.stop();
  }
  expect(failed).toEqual([]);
  expect(problems).toEqual([]);
});

/*
 * Starts `mycs share quick --tunnel none --include-sources` in the motion project, as the user's agent does, and
 * returns the snapshot URL it prints.
 */
async function quickShare(motion: MotionRun): Promise<{ url: string; stop: () => void }> {
  const args = ['share', 'quick', '--tunnel', 'none', '--include-sources'];
  const child = spawn(join(repo, 'bin', 'mycs'), args, { cwd: motion.project, env: motion.env });
  let out = '';
  let err = '';
  child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString()));
  const url = await new Promise<string>((done, fail) => {
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString();
      if (out.includes('\n')) done((JSON.parse(out.split('\n')[0]!) as { url: string }).url);
    });
    child.once('exit', (code) => fail(new Error(`mycs share quick exited ${code}: ${err}`)));
  });
  return { url, stop: () => child.kill('SIGTERM') };
}

clips(
  'a page with no motion version loads no part of the motion preview',
  async ({ page, studio }) => {
    const loaded: string[] = [];
    page.on('request', (request) => loaded.push(request.url()));
    await openHood(page, studio.url);
    await expect(page.getByTestId('review-player').locator('video')).toBeVisible();
    expect(loaded.filter((url) => /MotionFrame|\/motion\//.test(url))).toEqual([]);
  },
);
