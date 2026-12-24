import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { join } from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { appendEvent } from '../src/core/log.js';
import { processOwner } from '../src/core/process-owner.js';
import type { EventDataOf, EventInput } from '../src/core/schema/event.js';
import { type Studio, expect, recordedAssets, test } from './studio.js';

/*
 * The Now view while tools run, die and fail, and with an early result, on the recorded clips run
 * at the phone and the desktop size. A tool run is a process of the test that the work record
 * names, as the tool runtime writes it, so the test decides when it dies.
 */

const workers: ChildProcess[] = [];

test.afterEach(() => {
  for (const worker of workers.splice(0)) worker.kill('SIGKILL');
});

const now = (page: Page) => page.getByTestId('now');

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
}

// Browser code goes in as text, because the repo type-checks without the DOM library.
const overflow = (page: Page) =>
  page.evaluate(`(() => {
    const element = document.querySelector('[data-testid="now"]');
    return element.scrollWidth - element.clientWidth;
  })()`);

/*
 * The run goes on once the user answered its open gate.
 */
function goOn(studio: Studio): void {
  studio.mycs('gate', 'resolve', 'final', 'notes', '--by', 'user', '--note', 'Shorter, please');
}

function add(studio: Studio, input: Pick<EventInput, 'type' | 'data'>): void {
  const { run } = studio.events().at(-1)!;
  appendEvent(studio.project, { run, by: 'studio', ...input } as EventInput);
}

/*
 * Starts a process and records that it works on a part, as a tool run does.
 */
function startTool(
  studio: Studio,
  work: string,
  data: Omit<EventDataOf<'work.start'>, 'work' | 'owner'>,
): ChildProcess {
  const worker = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)']);
  workers.push(worker);
  const owner = { pid: worker.pid!, host: processOwner().host };
  add(studio, { type: 'work.start', data: { work, tool: 'video.cut', ...data, owner } });
  return worker;
}

test('a tool that runs shows with its part and a clock that moves, and says so when it dies', async ({
  page,
  studio,
}, testInfo) => {
  goOn(studio);
  await page.goto(studio.url);
  await expect(now(page)).toBeVisible();
  const cut = startTool(studio, 'wk_cut', { title: 'Cutting the clip', part: 'clip-3' });

  const line = page.getByTestId('now-work').getByRole('listitem');
  await expect(line).toContainText('Cutting the clip for clip 3');
  await expect(line).toHaveText(/ [2-9] s$/);
  const tile = page.getByTestId('now-part-clip-3');
  await expect(tile).toHaveAccessibleName('3 Blank spaces: No file yet. Working now');
  await expect(tile).toContainText('Working now');
  // The step is not changed by work alone.
  await expect(page.getByTestId('now-step-files')).toContainText('2 of 3 drafted');
  await shot(page, testInfo, 'live-work');

  cut.kill('SIGKILL');
  await expect(tile).toContainText('Work stopped', { timeout: 6000 });
  await expect(tile).not.toContainText('Working now');
  await expect(line).toHaveText(
    'Cutting the clip for clip 3 stopped: its process ended before it finished',
  );
  await expect(page.getByTestId('now-news')).toContainText('Cutting the clip for clip 3 stopped');
  expect(await overflow(page)).toBe(0);
  await shot(page, testInfo, 'dead-tool');
});

test('several pieces of work at once stay readable, and good ends leave no trace', async ({
  page,
  studio,
  isMobile,
}, testInfo) => {
  goOn(studio);
  startTool(studio, 'wk_1', { title: 'Cutting the clip', part: 'clip-1' });
  startTool(studio, 'wk_2', { title: 'Rendering the captions', part: 'clip-2' });
  studio.mycs('work', 'start', 'Writing the hooks');
  await page.goto(studio.url);

  const lines = page.getByTestId('now-work').getByRole('listitem');
  await expect(lines).toHaveCount(3);
  await expect(lines.last()).toContainText('Writing the hooks');
  // The state of a part stays next to the work on it.
  const tile = page.getByTestId('now-part-clip-1');
  await expect(tile).toContainText('Passed 8/10');
  await expect(tile).toContainText('Working now');
  const boxes = await Promise.all((await lines.all()).map((line) => line.boundingBox()));
  const rows = new Set(boxes.map((box) => box!.y)).size;
  if (isMobile) expect(rows).toBe(3);
  else expect(rows).toBeLessThan(3);
  expect(await overflow(page)).toBe(0);
  await shot(page, testInfo, 'work-at-once');

  for (const work of ['wk_1', 'wk_2']) {
    add(studio, { type: 'work.end', data: { work, outcome: 'done' } });
  }
  await expect(lines).toHaveCount(1);
  await expect(tile).not.toContainText('Working now');
  await expect(page.getByTestId('now-news')).not.toContainText('Cutting the clip');
});

test('a tool that failed says why on the page, until newer work for that clip', async ({
  page,
  studio,
}, testInfo) => {
  goOn(studio);
  startTool(studio, 'wk_1', { title: 'Cutting the clip', part: 'clip-2' });
  const reason = 'the disk is full';
  add(studio, { type: 'work.end', data: { work: 'wk_1', outcome: 'failed', reason } });
  await page.goto(studio.url);

  const tile = page.getByTestId('now-part-clip-2');
  await expect(tile).toContainText('Work failed');
  await expect(page.getByTestId('now-work')).toContainText(
    'Cutting the clip for clip 2 failed: the disk is full',
  );
  await shot(page, testInfo, 'failed-tool');

  startTool(studio, 'wk_2', { title: 'Cutting the clip', part: 'clip-2' });
  await expect(tile).toContainText('Working now');
  await expect(tile).not.toContainText('Work failed');
  await expect(page.getByTestId('now-news')).toContainText('the disk is full');
});

test('a run with nothing new for a while says for how long, and that a tool still runs', async ({
  page,
  studio,
}, testInfo) => {
  goOn(studio);
  await page.clock.install({ time: new Date() });
  await page.goto(studio.url);
  const quiet = page.getByTestId('now-quiet');
  await expect(now(page)).toBeVisible();
  await page.clock.runFor('14:00');
  await expect(quiet).toHaveCount(0);
  await page.clock.runFor('02:00');
  await expect(quiet).toHaveText(/^Nothing new for 1[56] min\.$/);

  startTool(studio, 'wk_1', { title: 'Rendering the film', part: 'clip-3' });
  await expect(page.getByTestId('now-work')).toContainText('Rendering the film for clip 3');
  await page.clock.runFor('10:00');
  await expect(quiet).toHaveText(
    /^Nothing new for \d+ min\. “Rendering the film for clip 3” still runs, since \S.*\.$/,
  );
  await shot(page, testInfo, 'quiet-run');

  // A job that waits for the user is not quiet: it is the user's turn.
  studio.mycs('gate', 'open', 'final', '--title', 'Ship the clips?');
  await expect(now(page).getByRole('heading', { level: 1 })).toContainText(
    'Waiting for your answer',
  );
  await expect(quiet).toHaveCount(0);
});

test('an early result is the picture of its clip, and is in the news and under its step', async ({
  page,
  studio,
}, testInfo) => {
  goOn(studio);
  const picture = recordedAssets.find((asset) => asset.type === 'image')!.id;
  await page.goto(studio.url);
  const tile = page.getByTestId('now-part-clip-3');
  await expect(tile).toBeDisabled();

  studio.mycs('show', picture, '--part', 'clip-3', '--title', 'First look');
  studio.mycs('show', '--text', 'Hook: the map has a hole in it', '--part', 'clip-3');

  await expect(tile.locator('img')).toBeVisible();
  await expect(tile).toContainText('No file yet');
  const news = page.getByTestId('now-news');
  await expect(news).toContainText('Early result for clip 3: First look');
  await expect(news).toContainText('Early result for clip 3: Hook: the map has a hole in it');
  await expect(news.locator('img')).toHaveCount(1);
  const step = page.getByTestId('now-step-files');
  await expect(step).toContainText('2 of 3 drafted');
  await step.getByRole('button', { name: /^Show what came out of/ }).click();
  await expect(step).toContainText('Hook: the map has a hole in it');
  await shot(page, testInfo, 'early-result');

  await tile.click();
  await expect(page.getByRole('dialog')).toContainText('This is an early result');
});

test('the news of an early video shows its picture, and of a sound a link with no file name', async ({
  page,
  studio,
}, testInfo) => {
  goOn(studio);
  const video = recordedAssets.find((asset) => asset.type === 'video')!.id;
  const tone = join(studio.project, 'tone.wav');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=d=1', tone]);
  studio.mycs('asset', 'add', tone, '--licence', 'own', '--source', 'test');
  const sound = studio.events().findLast((event) => event.type === 'asset.add')!.data['asset'];
  studio.mycs('show', video, '--part', 'clip-3', '--title', 'First cut');
  studio.mycs('show', String(sound), '--part', 'clip-3', '--title', 'The voice');
  await page.goto(studio.url);

  const lines = page.getByTestId('now-news').getByRole('listitem');
  const voice = lines.filter({ hasText: 'The voice' });
  await expect(voice.getByRole('link')).toHaveText('Open the file');
  await expect(voice).not.toContainText('.wav');
  const cut = lines.filter({ hasText: 'First cut' });
  await cut.scrollIntoViewIfNeeded();
  await expect(cut.getByRole('link', { name: 'Open the file' }).locator('video')).toBeVisible();
  expect(await overflow(page)).toBe(0);
  await shot(page, testInfo, 'early-files');
});
