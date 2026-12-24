import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { expect, test } from './studio.js';

/*
 * The Now view against the recorded clips run, at the phone and the desktop size. The run has
 * three planned clips: clip 1 passed its review with 8, clip 2 has a new version after the
 * user's notes on the first, clip 3 is not started. The final gate is open.
 */

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
}

// Browser code goes in as text, because the repo type-checks without the DOM library.
const overflow = (page: Page) =>
  page.evaluate(`Math.max(...['html', '[data-testid="now"]'].map((selector) => {
    const element = document.querySelector(selector);
    return element.scrollWidth - element.clientWidth;
  }))`);

test('a run opens on Now: where the job is, what waits on the user and how each clip does', async ({
  page,
  studio,
}, testInfo) => {
  await page.goto(studio.url);

  const now = page.getByTestId('now');
  await expect(now.getByRole('heading', { level: 1 })).toHaveText(
    'Waiting for your answer: Ship the clips?',
  );
  await expect(now).toContainText('Making the clips: 1 of 3 passed');
  await expect(now.getByTestId('now-last')).toContainText('Last new output:');
  await expect(page.getByRole('button', { name: 'Now', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(now.getByTestId('now-part-clip-1')).toHaveAccessibleName(
    '1 Sea monsters: Passed 8/10',
  );
  await expect(now.getByTestId('now-part-clip-2')).toHaveAccessibleName(
    '2 The flat earth: Fixed, waiting for review',
  );
  await expect(now.getByTestId('now-part-clip-3')).toHaveAccessibleName(
    '3 Blank spaces: Not started',
  );
  await expect(now.getByTestId('now-step-plan')).toContainText('3 clips planned');
  await expect(now.getByTestId('now-step-files')).toContainText('2 of 3 drafted');
  // The workbench is out of the way.
  await expect(page.getByTestId('centre')).toHaveCount(0);
  expect(await overflow(page)).toBe(0);
  await shot(page, testInfo, 'now');
});

test('the progress comes before the clips on a phone', async ({ page, studio, isMobile }) => {
  test.skip(!isMobile, 'A desktop has room for both.');
  await page.goto(studio.url);
  const top = async (id: string) => (await page.getByTestId(id).boundingBox())!.y;
  await expect(page.getByTestId('now-grid')).toBeVisible();
  expect(await top('now-steps')).toBeLessThan(await top('now-grid'));
  expect(await top('now-grid')).toBeLessThan(await top('now-news'));
});

test('one film in two sizes shows its preview, its time line and its first shots at once', async ({
  page,
  studio,
  isMobile,
}, testInfo) => {
  const shots = [
    ['pier', 'The pier', 0, 6],
    ['boat', 'The boat', 6, 9],
    ['bell', 'The bell', 9, 16],
  ] as const;
  const plan = join(studio.project, 'film-plan.json');
  const rows = shots.map(([id, title, in_s, out_s]) => ({
    ...{ id, title, in_s, out_s },
    ...{ hook: 'An opening', why: 'It sets the place' },
  }));
  const deliverables = [
    { id: 'wide', title: 'Harbour film, wide', length_s: 16 },
    { id: 'tall', title: 'Harbour film, tall', length_s: 16 },
  ];
  writeFileSync(plan, JSON.stringify({ rows, deliverables }));
  // The first cut of the recorded run: a file named by its asset id, 9:16.
  const clip = studio.events().find((event) => event.type === 'version.add')!.data['asset'];
  studio.mycs('run', 'start', '--title', 'Harbour film', '--size', 'quick');
  studio.mycs('doc', 'put', 'storyboard', 'plan', '--file', plan);
  studio.mycs(
    ...[
      'asset',
      'add',
      join(studio.project, 'assets/video.edit', `${String(clip)}.mp4`),
      '--slot',
      'pier',
    ],
    ...['--licence', 'public-domain', '--source', 'made for this test'],
  );

  await page.goto(studio.url);
  const now = page.getByTestId('now');
  await expect(now.getByRole('heading', { level: 1 })).toHaveText(
    'Making the shots: 1 of 3 drafted',
  );
  await expect(now.getByTestId('now-step-files')).toContainText('Put together the files');
  const box = async (id: string) => (await page.getByTestId(id).boundingBox())!;
  // The tiles take the shape of the 9:16 clip once it loads.
  await expect
    .poll(async () => {
      const tile = await now.locator('.npic').first().boundingBox();
      return tile!.width / tile!.height;
    })
    .toBeCloseTo(9 / 16, 1);
  // The log holds no length for this file; a video often starts empty, so the tile shows its middle.
  const still = now.getByTestId('now-grid').locator('video').first();
  await expect
    .poll(() =>
      still.evaluate((element) => {
        const video = element as unknown as { currentTime: number; duration: number };
        return video.currentTime / video.duration;
      }),
    )
    .toBeCloseTo(0.5, 1);
  expect((await box('now-player')).y).toBeLessThan((await box('now-strip')).y);
  expect((await box('now-strip')).y).toBeLessThan((await box('now-grid')).y);
  if (isMobile) expect((await box('now-steps')).y).toBeGreaterThan((await box('now-grid')).y);
  else expect((await box('now-grid')).y).toBeLessThan(page.viewportSize()!.height - 100);
  expect(await overflow(page)).toBe(0);
  await shot(page, testInfo, 'now-one-file');

  // Once a finished file is there, the preview opens on it, and a shot never locks it out.
  const files = now.getByTestId('now-files');
  await expect(files.getByRole('button', { name: /Harbour film, tall/ })).toBeDisabled();
  const take = studio.events().findLast((event) => event.type === 'asset.add')!.data['asset'];
  studio.mycs('version', 'add', 'wide', '--asset', String(take));
  const title = now.getByTestId('now-detail').getByRole('heading');
  await expect(title).toHaveText('Harbour film, wide');
  await now.getByTestId('now-part-pier').click();
  await expect(title).toHaveText('The pier');
  await files.getByRole('button', { name: /Harbour film, wide/ }).click();
  await expect(title).toHaveText('Harbour film, wide');
  await expect(now.getByTestId('now-grid').locator('video')).toHaveCount(1);
});

test('a job shows its step in the words of its workflow, and the parts of each finished file', async ({
  page,
  studio,
}, testInfo) => {
  const plan = join(studio.project, 'two-files.json');
  writeFileSync(
    plan,
    JSON.stringify({
      rows: [
        { id: 'pool', title: 'The empty pool', in_s: 0, out_s: 8, deliverable: 'video' },
        { id: 'dive', title: 'The dive', in_s: 8, out_s: 10, deliverable: 'video' },
        { id: 'splash', title: 'The splash', deliverable: 'teaser' },
      ],
      deliverables: [
        { id: 'video', title: 'Low Tide, the video', length_s: 10 },
        { id: 'teaser', title: 'Low Tide, the teaser', length_s: 6 },
      ],
    }),
  );
  studio.mycs('run', 'start', '--title', 'Low Tide', '--size', 'quick', '--workflow', 'short-film');
  studio.mycs('stage', 'W2');
  studio.mycs('doc', 'put', 'storyboard', 'plan', '--file', plan);
  studio.mycs('stage', 'W3');
  studio.mycs('stage', 'W4', '--nothing-to-show', 'You sent the scenes yourself');

  await page.goto(studio.url);
  const now = page.getByTestId('now');
  await expect(now.getByRole('heading', { level: 1 })).toHaveText(
    '3 scenes planned, none drafted yet',
  );
  await expect(now.getByTestId('now-current')).toHaveText(
    'Step now: Put the film togetherYou will see: the whole film with its sound',
  );
  await expect(now.getByTestId('now-news')).toContainText(
    'Nothing to show from “Make the scenes”: You sent the scenes yourself',
  );
  const video = now.getByRole('region', { name: 'The scenes of Low Tide, the video' });
  await expect(video).toContainText('The empty pool');
  await expect(video).toContainText('The dive');
  await expect(video).not.toContainText('The splash');
  await expect(video.getByTestId('now-strip')).toBeVisible();
  const teaser = now.getByRole('region', { name: 'The scenes of Low Tide, the teaser' });
  await expect(teaser.getByRole('listitem')).toHaveText(/The splash/);
  await expect(teaser.getByTestId('now-strip')).toHaveCount(0);
  expect(await overflow(page)).toBe(0);
  await shot(page, testInfo, 'now-words');
});

test('a filter shows only the clips in that state', async ({ page, studio }) => {
  await page.goto(studio.url);
  const tiles = page.getByTestId('now-grid').getByRole('listitem');
  await expect(tiles).toHaveCount(3);

  const passed = page.getByRole('button', { name: 'Passed 1' });
  await passed.click();
  await expect(passed).toHaveAttribute('aria-pressed', 'true');
  await expect(tiles).toHaveCount(1);
  await expect(tiles.first()).toContainText('Passed 8/10');

  await page.getByRole('button', { name: 'All 3' }).click();
  await expect(tiles).toHaveCount(3);
});

test('a clip opens to play its newest version, and closes with the focus back on it', async ({
  page,
  studio,
}, testInfo) => {
  await page.goto(studio.url);
  const tile = page.getByTestId('now-part-clip-2');
  await tile.focus();
  await page.keyboard.press('Enter');

  const box = page.getByRole('dialog', { name: '2 The flat earth' });
  await expect(box).toContainText('Fixed, waiting for review');
  await expect(box).toContainText('v2');
  const video = box.locator('video');
  await expect
    .poll(() =>
      video.evaluate((element) => (element as unknown as { readyState: number }).readyState),
    )
    .toBeGreaterThan(0);
  await shot(page, testInfo, 'now-detail');

  await page.keyboard.press('Escape');
  await expect(box).toHaveCount(0);
  await expect(tile).toBeFocused();
});

test('a failed review shows its reason on the clip and in the review step', async ({
  page,
  studio,
}) => {
  const version = studio
    .events()
    .findLast((event) => event.type === 'version.add' && event.data['deliverable'] === 'clip-2')!;
  await page.goto(studio.url);
  await expect(page.getByTestId('now-part-clip-2')).toContainText('Fixed');
  studio.mycs(
    ...['check', 'record', '--asset', String(version.data['asset']), '--kind', 'reviewed'],
    ...['--name', 'reviewer', '--verdict', 'fail', '--note', 'The caption covers the map.'],
  );

  await expect(page.getByTestId('now-part-clip-2')).toContainText('Needs a fix');
  await page.getByRole('button', { name: 'Show what came out of: Review' }).click();
  const review = page.getByTestId('now-step-review');
  await expect(review).toContainText('2 checked: 1 passed, 1 needs a fix');
  await expect(review).toContainText('The caption covers the map.');
  await review.getByRole('button', { name: '2 The flat earth' }).click();
  await expect(page.getByRole('dialog')).toContainText('The caption covers the map.');
});

test('the user answers the open gate on Now', async ({ page, studio }) => {
  await page.goto(studio.url);
  await page
    .getByTestId('gate-banner')
    .getByRole('button', { name: /^Reject/ })
    .click();
  await expect(page.getByTestId('gate-banner')).toHaveCount(0);
  await expect(page.getByTestId('now-news')).toContainText('You said no: Ship the clips?');
  expect(studio.events().at(-1)).toMatchObject({
    type: 'gate.resolve',
    by: 'user',
    data: { gate: 'final', answer: 'reject' },
  });
});

test('Under the hood opens the old screens, and the palette moves between the two', async ({
  page,
  studio,
}) => {
  await page.goto(studio.url);
  await page.getByRole('button', { name: 'Under the hood' }).click();
  await expect(page.getByTestId('review-room')).toBeVisible();
  await expect(page.getByTestId('stages')).toBeVisible();
  await expect(page.getByTestId('now')).toHaveCount(0);

  const run = async (title: string) => {
    await page.keyboard.press('ControlOrMeta+k');
    await page.keyboard.type(title);
    await page.keyboard.press('Enter');
  };
  await run('Show Now');
  await expect(page.getByTestId('now')).toBeVisible();
  await run('Show clips: Passed');
  await expect(page.getByTestId('now-grid').getByRole('listitem')).toHaveCount(1);
  await run('Go to W3');
  await expect(page.getByTestId('centre')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'W3 Production' })).toBeVisible();
});

test('a clip opens in the review room at the version Now showed', async ({ page, studio }) => {
  await page.goto(studio.url);
  await page.getByTestId('now-part-clip-1').click();
  await page.getByRole('button', { name: 'Open in the review room' }).click();
  await expect(page.getByTestId('review-room')).toContainText('clip-1 v1');
  // The way back shows the clips, not the box again.
  await page.getByRole('button', { name: 'Now', exact: true }).click();
  await expect(page.getByTestId('now-grid')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a finished run shows its clips as finished and never as failed', async ({ page, studio }) => {
  studio.mycs('gate', 'resolve', 'final', 'accept-not-run', '--by', 'user');
  studio.mycs('end');
  await page.goto(`${studio.url}/#/?view=now`);
  const now = page.getByTestId('now');
  await expect(now.getByRole('heading', { level: 1 })).toHaveText('Finished: 1 clip delivered');
  await expect(now.getByTestId('now-part-clip-1')).toContainText('Delivered');
  await expect(now.getByTestId('now-part-clip-2')).toContainText('Ready');
  await expect(now.getByTestId('now-part-clip-3')).toContainText('Not made');
  await now.getByTestId('now-part-clip-1').click();
  await expect(page.getByRole('dialog').locator('video')).toBeVisible();
});
