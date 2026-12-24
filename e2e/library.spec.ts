import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Page } from '@playwright/test';
import { type Studio, expect, openHood, test } from './studio.js';

/*
 * The library page (`#/library`) and the wrap report (W7) against the recorded clips run, at a
 * phone and a desktop size. A second project, made with the CLI, stands for an earlier job.
 */

/**
 * Makes a second studio project next to the served one, with one quick run that keeps a text
 * source as version 1 of `card`, as `mycs init`, `mycs run start`, `mycs asset add` and
 * `mycs version add` do; init adds it to the studio home's list. Returns its folder.
 */
function otherProject(studio: Studio): string {
  const other = join(dirname(studio.project), 'spring-promo');
  const run = (...args: string[]) => studio.mycs('--project', other, ...args);
  run('init');
  run(
    ...['run', 'start', '--title', 'Spring promo', '--size', 'quick'],
    ...['--workflow', 'still-image', '--budget', '0', '--gates', 'autopilot', '--by', 'user'],
  );
  writeFileSync(join(other, 'sources', 'card.txt'), 'Spring promo: the end card text.');
  run(
    ...['asset', 'add', join(other, 'sources', 'card.txt'), '--licence', 'CC-BY-4.0'],
    ...['--source', 'https://example.org/card'],
  );
  const record = readFileSync(join(other, '.my-creative-studio', 'assets.jsonl'), 'utf8');
  run('version', 'add', 'card', '--asset', (JSON.parse(record) as { id: string }).id);
  return other;
}

/**
 * Makes a third studio project with one quick run that has a take (a still in the slot `cover`)
 * and no version or delivered file yet. Returns its folder.
 */
function takeOnlyProject(studio: Studio): string {
  const other = join(dirname(studio.project), 'poster-draft');
  const run = (...args: string[]) => studio.mycs('--project', other, ...args);
  run('init');
  run(
    ...['run', 'start', '--title', 'Poster draft', '--size', 'quick'],
    ...['--workflow', 'still-image', '--budget', '0', '--gates', 'autopilot', '--by', 'user'],
  );
  const still = join(other, 'sources', 'cover.png');
  execFileSync('ffmpeg', [
    ...['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180'],
    ...['-frames:v', '1', '-update', '1', still],
  ]);
  run('asset', 'add', still, '--licence', 'CC0-1.0', '--source', 'made here', '--slot', 'cover');
  return other;
}

/**
 * The user passes the final gate with the checks that did not run, then the agent ends the run.
 */
function endRun(studio: Studio): void {
  studio.mycs('gate', 'resolve', 'final', 'accept-not-run', '--by', 'user');
  studio.mycs('end');
}

const card = (page: Page, title: string) => page.locator('article.lcard', { hasText: title });

test('the library lists the runs of every known project and filters them', async ({
  page,
  studio,
}) => {
  otherProject(studio);
  await page.goto(`${studio.url}/#/library`);

  await expect(page.getByTestId('library-count')).toHaveText('2 of 2 runs');
  const lecture = card(page, 'Lecture clips');
  await expect(lecture.locator('.chip').first()).toHaveText('waiting');
  await expect(lecture).toContainText('project/r1 · clips');
  // The poster is the newest version of the run, loaded from the library media route.
  await expect(lecture.locator('.lposter video')).toHaveAttribute(
    'src',
    /^\/library\/media\/[0-9a-f]{12}\/assets\/.+\.mp4#t=0\.5$/,
  );
  await expect(card(page, 'Spring promo')).toContainText('Open with mycs serve in spring-promo');
  // A run with no delivered picture says so where the poster goes.
  await expect(card(page, 'Spring promo').locator('.lposter')).toHaveText(
    'No delivered picture yet',
  );
  // The theme picker is on the library page too, at every size.
  await expect(page.getByRole('combobox', { name: 'Theme' })).toBeVisible();

  await page.getByRole('combobox', { name: 'Workflow' }).selectOption('clips');
  await expect(page.getByTestId('library-count')).toHaveText('1 of 2 runs');
  await expect(card(page, 'Spring promo')).toHaveCount(0);

  await page.getByRole('combobox', { name: 'Workflow' }).selectOption('');
  await page.getByRole('searchbox', { name: 'Search the library' }).fill('spring');
  await expect(page.getByTestId('library-count')).toHaveText('1 of 2 runs');
  await expect(card(page, 'Lecture clips')).toHaveCount(0);

  await page.getByRole('searchbox', { name: 'Search the library' }).fill('');
  await page.getByRole('combobox', { name: 'AI-made' }).selectOption('yes');
  await expect(page.getByTestId('library-none')).toContainText('No run matches');
});

test('a run with a take and no version shows its newest take as the poster', async ({
  page,
  studio,
}) => {
  takeOnlyProject(studio);
  otherProject(studio);
  await page.goto(`${studio.url}/#/library`);

  await expect(page.getByTestId('library-count')).toHaveText('3 of 3 runs');
  const draft = card(page, 'Poster draft');
  // A card loads its poster once it comes near the screen.
  await draft.scrollIntoViewIfNeeded();
  const poster = draft.locator('.lposter img');
  await expect(poster).toHaveAttribute('src', /^\/library\/media\/[0-9a-f]{12}\/assets\/.+\.png$/);
  // The take is a real file the run made: the page loads it from the library media route.
  await expect
    .poll(() =>
      poster.evaluate((node) => (node as unknown as { naturalWidth: number }).naturalWidth),
    )
    .toBe(320);
  // A run whose only file is a text version still has no picture to show.
  await expect(card(page, 'Spring promo').locator('.lposter')).toHaveText(
    'No delivered picture yet',
  );
});

test('Cmd K opens the library palette with its actions, / goes to the search, and a waiting gate is one command away', async ({
  page,
  studio,
}) => {
  otherProject(studio);
  await page.goto(`${studio.url}/#/library`);
  await expect(page.getByTestId('library-count')).toHaveText('2 of 2 runs');
  const count = page.getByTestId('library-count');
  const palette = page.getByRole('dialog');

  // Every action of the page is a command; one of another project says why it cannot run here.
  await page.keyboard.press('ControlOrMeta+k');
  await expect(palette).toBeVisible();
  // Each option's text: its title, then its key or the reason it cannot run.
  const options = await palette.getByRole('option').allTextContents();
  expect(options).toEqual(
    expect.arrayContaining([
      'Go to the waiting gate: Lecture clips',
      'Search the library/',
      'Show workflow: clips',
      'Show state: waiting',
      'Started: last 7 days',
      'Show AI-made runs only',
      'Open in the review room: Lecture clips',
      'Open the wrap report: Lecture clips',
      'Show the files of Spring promo',
      'Reuse here: card from Spring promo',
      'Open in the review room: Spring promoOpen with mycs serve in spring-promo',
      'Back to the run page',
    ]),
  );
  // A filter command sets the filter its control shows.
  await page.keyboard.type('Show workflow: clips');
  await page.keyboard.press('Enter');
  await expect(palette).toHaveCount(0);
  await expect(count).toHaveText('1 of 2 runs');
  await expect(page.getByRole('combobox', { name: 'Workflow' })).toHaveValue('clips');

  // `/` puts the focus in the search; the palette chord still works from there.
  await page.keyboard.press('/');
  await expect(page.getByRole('searchbox', { name: 'Search the library' })).toBeFocused();
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('Go to the waiting gate');
  await page.keyboard.press('Enter');

  await expect(page).toHaveURL(/#\/\?run=r1$/);
  await expect(page.getByTestId('gate-banner')).toContainText('Ship the clips?');
});

test('the library opens a run of this project in the review room', async ({ page, studio }) => {
  await page.goto(studio.url);
  await page.getByRole('button', { name: 'Open the command palette' }).click();
  await page.keyboard.type('Open the library');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/library$/);

  await card(page, 'Lecture clips').getByRole('button', { name: 'Review room' }).click();

  await expect(page).toHaveURL(/#\/\?run=r1&view=review$/);
  await expect(page.getByTestId('review-room')).toBeVisible();
});

test('the library reuses a file of an earlier job in the current run with its rights record', async ({
  page,
  studio,
}) => {
  otherProject(studio);
  await page.goto(`${studio.url}/#/library`);
  const promo = card(page, 'Spring promo');
  await promo.getByRole('button', { name: 'Files (1)' }).click();
  const file = promo.locator('.lfiles li');
  await expect(file).toContainText('CC-BY-4.0 · https://example.org/card');

  await file.getByRole('button', { name: 'Reuse here' }).click();

  await expect(file.getByRole('status')).toHaveText(
    /^Added to run r1 as as_[0-9A-Za-z]+, with its rights record\.$/,
  );
  const added = studio.events().at(-1);
  expect(added).toMatchObject({ type: 'asset.add', run: 'r1' });
  const records = readFileSync(join(studio.project, '.my-creative-studio', 'assets.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as { id: string; path: string });
  const copy = records.find((record) => record.id === added?.data['asset']);
  expect(copy).toMatchObject({
    made: { tool: 'library.reuse', settings: { from_project: 'spring-promo', reused_by: 'user' } },
    cost_usd: 0,
    rights: { licence: 'CC-BY-4.0', source: 'https://example.org/card', ai_made: false },
  });
  expect(readFileSync(join(studio.project, copy!.path), 'utf8')).toBe(
    'Spring promo: the end card text.',
  );
});

test('an ended run shows its wrap report under the hood, also from the library', async ({
  page,
  studio,
}) => {
  endRun(studio);
  const markdown = readFileSync(join(studio.project, 'wrap', 'r1.md'), 'utf8');
  expect(markdown).toContain('# Wrap: Lecture clips');
  // One delivered file reads in the singular, in the file as on the page.
  expect(markdown).toContain('1 delivered file, 0 AI-made.');
  // The checks of the rejected first take of clip 2 block nothing, in the file as on the page.
  expect(markdown).toContain(
    'Checks: 24 pass, 1 fail (1 information only), 2 not run (1 information only);',
  );

  await openHood(page, studio.url);

  const wrap = page.getByTestId('wrap');
  await expect(wrap).toBeVisible();
  await expect(wrap.getByTestId('wrap-promise')).toContainText(
    '2 of 3 finished, 1 exported for a platform, 1 missing',
  );
  await expect(wrap.getByTestId('wrap-checks')).toContainText(
    '24 pass · 1 fail (1 information only) · 2 not run (1 information only) · 3 rounds',
  );
  await expect(wrap.getByTestId('wrap-spend')).toContainText(
    'settled $0.00 · reserved $0.00 · budget $10.00',
  );
  await expect(wrap.getByTestId('wrap-stages')).toContainText('W0');
  await expect(wrap.getByTestId('wrap-tools')).toContainText('video.cut');
  await expect(wrap.getByTestId('wrap-rights')).toContainText('1 file · 0 AI-made');
  await expect(wrap.getByTestId('wrap-files')).toContainText('1 file');
  await expect(wrap.getByTestId('wrap-lessons')).toContainText('0 written · 3 proposed');
  // The key numbers lead the report, each with its label.
  const numbers = wrap.getByRole('definition');
  await expect(wrap.getByRole('term')).toHaveText([
    'Finished',
    'Checks',
    'Review',
    'Spend',
    'Time',
  ]);
  await expect(numbers.nth(0)).toHaveText('2 of 31 exported for a platform');
  await expect(numbers.nth(1)).toHaveText(
    '24 pass1 fail (1 information only) · 2 not run (1 information only)',
  );
  // Only the blocking checks set the tone: the one fail is information only, a not-run blocks.
  await expect(wrap.locator('.wstat').nth(1)).toHaveAttribute('data-tone', 'warn');
  // The final gate rounds lead; the reviewer's rounds come from its reviewed checks.
  await expect(numbers.nth(2)).toHaveText('3 rounds2 notes · reviewer 1 round, 0 findings');
  await expect(wrap.getByTestId('wrap-checks')).toContainText(
    '1 reviewer round with 0 findings (0 fixed).',
  );
  await expect(numbers.nth(3)).toHaveText('$0.00of $10.00');
  // The delivered file shows as media first: its asset record's file, from the studio server.
  const delivered = wrap.getByTestId('wrap-files').locator('video');
  await expect(delivered).toHaveAttribute(
    'src',
    /^\/media\/assets\/deliver\.platform\/as_[0-9A-Z]+\.mp4#t=0\.5$/,
  );
  await expect
    .poll(() =>
      delivered.evaluate((video) => (video as unknown as { readyState: number }).readyState),
    )
    .toBeGreaterThan(0);
  await expect(wrap.getByTestId('wrap-files')).toContainText('clip-1 for reels');
  // Each stage has its own row with its time.
  await expect(wrap.getByTestId('wrap-stages').locator('li').first()).toHaveText('W0 Brief0.2 s');

  await page.goto(`${studio.url}/#/library`);
  await expect(card(page, 'Lecture clips').locator('.chip').first()).toHaveText('ended');
  await card(page, 'Lecture clips').getByRole('button', { name: 'Wrap' }).click();
  await expect(page).toHaveURL(/#\/\?run=r1&view=wrap$/);
  await expect(page.getByTestId('wrap')).toBeVisible();
});

test('a lesson the agent writes shows in the wrap report', async ({ page, studio }) => {
  endRun(studio);
  studio.mycs(
    ...['learn', 'add', 'Keep captions inside the safe zone before the first review'],
    ...['--note', 'techniques/word-highlight-captions'],
  );

  await page.goto(`${studio.url}/#/?run=r1&view=wrap`);

  const lessons = page.getByTestId('wrap-lessons');
  await expect(lessons).toContainText('1 written · 3 proposed');
  await expect(lessons).toContainText('Keep captions inside the safe zone before the first review');
  await expect(lessons.locator('.chip', { hasText: 'this project' })).toHaveCount(1);
});
