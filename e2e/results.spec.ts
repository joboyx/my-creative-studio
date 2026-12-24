import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import type { Locator, Page, TestInfo } from '@playwright/test';
import { addClipsJob } from './made-jobs.js';
import { type Studio, expect, test } from './studio.js';

/*
 * Results and Plan, and a note that opens an ended job again, at the phone and the desktop size.
 */

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
}

// Browser code goes in as text, because the repo type-checks without the DOM library.
const overflow = (page: Page, view: string) =>
  page.evaluate(`Math.max(...['html', '[data-testid="${view}"]'].map((selector) => {
    const element = document.querySelector(selector);
    return element.scrollWidth - element.clientWidth;
  }))`);

const tab = (page: Page, name: RegExp | string) =>
  page.getByRole('navigation', { name: 'Pages of the run' }).getByRole('button', { name });

/*
 * True while an element lies in the window from edge to edge.
 */
async function inWindow(page: Page, element: Locator): Promise<boolean> {
  const box = (await element.boundingBox())!;
  const { width, height } = page.viewportSize()!;
  return box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height;
}

const player = (page: Page) => page.getByTestId('review-player').locator('video, audio');
const current = (media: Locator) =>
  media.evaluate((element) => (element as unknown as { currentTime: number }).currentTime);

/*
 * A free film job of one file, `film`, with one version, that ended.
 */
function endedFilm(studio: Studio): void {
  studio.mycs('run', 'start', '--title', 'Harbour film', '--size', 'quick');
  addVersion(studio, 'film', 'null');
  studio.mycs('end');
}

const last = (studio: Studio, type: string) =>
  studio.events().findLast((event) => event.type === type);

/*
 * Makes the next version of a file: the first cut of the recorded run through an ffmpeg filter.
 */
function addVersion(studio: Studio, deliverable: string, filter: string): void {
  const cut = studio.events().find((event) => event.type === 'version.add')!.data['asset'];
  const file = join(studio.project, 'next.mp4');
  const made = spawnSync('ffmpeg', [
    ...['-v', 'error', '-y', '-i', join(studio.project, 'assets/video.edit', `${String(cut)}.mp4`)],
    ...['-vf', filter, file],
  ]);
  expect(made.status, made.stderr.toString()).toBe(0);
  studio.mycs('asset', 'add', file, '--licence', 'public-domain', '--source', 'made for this test');
  const added = String(last(studio, 'asset.add')!.data['asset']);
  studio.mycs('version', 'add', deliverable, '--asset', added);
}

test('a finished job opens on Results: every file as a card, one open to play, and a way to keep it', async ({
  page,
  studio,
  isMobile,
}, testInfo) => {
  addClipsJob(studio, 50);
  await page.goto(studio.url);

  const results = page.getByTestId('results');
  await expect(results.getByRole('heading', { level: 1 })).toHaveText(
    '50 clips are ready to watch',
  );
  await expect(tab(page, 'Results 50')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByTestId('results-files').getByRole('listitem')).toHaveCount(50);
  const open = page.getByTestId('result-open');
  await expect(open.getByRole('heading')).toHaveText('01 Harbour moment 1');

  await page.getByTestId('result-clip-07').click();

  await expect(open.getByRole('heading')).toHaveText('07 Harbour moment 7');
  await expect.poll(() => current(player(page))).toBeGreaterThan(0);
  await expect.poll(() => inWindow(page, page.getByTestId('review-player'))).toBe(true);
  expect(await overflow(page, 'results')).toBe(0);
  const download = page.waitForEvent('download');
  await open.getByRole('link', { name: 'Download', exact: true }).click();
  expect((await download).suggestedFilename()).toBe('clip-07-v1.mp4');
  if (!isMobile) {
    // The opened file is beside the cards, and stays there while they scroll.
    await page.getByTestId('result-clip-50').scrollIntoViewIfNeeded();
    expect(await inWindow(page, page.getByTestId('review-player'))).toBe(true);
  }
  await shot(page, testInfo, 'results-many');
});

test('a phone goes from file to file on the player, and back to the card that is open', async ({
  page,
  studio,
  isMobile,
}, testInfo) => {
  addClipsJob(studio, 50);
  await page.goto(studio.url);
  const open = page.getByTestId('result-open');
  const title = open.getByRole('heading');
  const moves = page.getByRole('group', { name: 'Move between the files' });
  await page.getByTestId('result-clip-07').click();
  await expect(title).toHaveText('07 Harbour moment 7');
  if (!isMobile) {
    // The cards are beside the player.
    await expect(moves).toBeHidden();
    await shot(page, testInfo, 'phone-next');
    return;
  }

  const next = moves.getByRole('button', { name: 'Next' });
  await next.click();
  await expect(title).toHaveText('08 Harbour moment 8');
  await expect.poll(() => current(player(page))).toBeGreaterThan(0);
  await expect.poll(() => inWindow(page, page.getByTestId('review-player'))).toBe(true);
  expect(await inWindow(page, moves)).toBe(true);
  expect(await overflow(page, 'results')).toBe(0);
  await expect(moves).toContainText('8 of 50');
  await shot(page, testInfo, 'phone-next');

  // The keyboard: the button keeps the focus, also at the last file, and the palette has the moves.
  await expect(next).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(title).toHaveText('09 Harbour moment 9');
  const run = async (command: string) => {
    await page.keyboard.press('ControlOrMeta+k');
    await page.keyboard.type(command);
    await page.keyboard.press('Enter');
  };
  await run('Play the previous file');
  await expect(title).toHaveText('08 Harbour moment 8');
  await expect.poll(() => inWindow(page, page.getByTestId('review-player'))).toBe(true);

  const card = page.getByTestId('result-clip-08');
  expect(await inWindow(page, card)).toBe(false);
  await moves.getByRole('button', { name: 'All files' }).click();
  await expect.poll(() => inWindow(page, card)).toBe(true);
  await expect(card).toBeFocused();

  await page.getByTestId('result-clip-50').click();
  await expect(next).toHaveAttribute('aria-disabled', 'true');
  await run('Show all files');
  await expect.poll(() => inWindow(page, page.getByTestId('result-clip-50'))).toBe(true);
});

test('a half-written note stays on its version and its time while a new version comes', async ({
  page,
  studio,
}, testInfo) => {
  studio.mycs('run', 'start', '--title', 'Harbour film', '--size', 'quick');
  addVersion(studio, 'film', 'null');
  const v1 = last(studio, 'version.add')!.data['asset'];
  await page.goto(`${studio.url}/#/?view=results`);
  const open = page.getByTestId('result-open');
  const version = (name: string) => open.getByRole('button', { name, exact: true });
  const note = page.getByLabel('What should change?');
  await expect(page.getByTestId('review-timeline')).toHaveAttribute(
    'aria-valuemax',
    /^(1|1\.\d+)$/,
  );
  await page.getByTestId('review-timeline').focus();
  await page.keyboard.press('ArrowRight');
  await note.fill('Hold this pic');
  await expect(open).toContainText('newest version');

  addVersion(studio, 'film', 'negate');

  const offer = open.getByRole('button', { name: 'Show v2' });
  await expect(offer).toBeVisible();
  await expect(open).toContainText('older version');
  await expect(version('v1')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('note-where')).toHaveText('at 0:00.5');
  await expect(note).toHaveValue('Hold this pic');
  expect(await overflow(page, 'results')).toBe(0);
  await offer.scrollIntoViewIfNeeded();
  await shot(page, testInfo, 'new-version-while-writing');

  await note.fill('Hold this picture longer');
  await page.getByRole('button', { name: 'Send note' }).click();
  await expect
    .poll(() => last(studio, 'note.add')?.data)
    .toMatchObject({ asset: v1, at_s: 0.5, text: 'Hold this picture longer' });
  // The form is empty again, so the page goes on to the newest version.
  await expect(version('v2')).toHaveAttribute('aria-pressed', 'true');

  await note.fill('Brighter');
  addVersion(studio, 'film', 'hflip');
  await open.getByRole('button', { name: 'Show v3' }).click();
  await expect(version('v3')).toHaveAttribute('aria-pressed', 'true');
  await expect(note).toHaveValue('Brighter');
  await expect(open.getByRole('button', { name: 'Show v3' })).toHaveCount(0);
});

test('a half-written note is still there after a look at another file and another page', async ({
  page,
  studio,
}) => {
  addClipsJob(studio, 3);
  await page.goto(studio.url);
  const title = page.getByTestId('result-open').getByRole('heading');
  const note = page.getByLabel('What should change?');
  const where = page.getByTestId('note-where');
  await page.getByTestId('result-clip-01').click();
  await expect(title).toHaveText('01 Harbour moment 1');
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await expect.poll(() => current(player(page))).toBeGreaterThan(0.1);
  await note.focus();
  // The time still moves until the player has paused.
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await page.getByTestId('review-timeline').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(where).toHaveText('on the whole version');
  await page.keyboard.press('ArrowRight');
  await expect(where).toHaveText('at 0:00.5');
  await note.fill('Hold this pic');
  const at = await current(player(page));

  await page.getByTestId('result-clip-02').click();
  await expect(title).toHaveText('02 Harbour moment 2');
  await expect(note).toHaveValue('');
  await note.fill('Louder');

  await page.getByTestId('result-clip-01').click();
  await expect(note).toHaveValue('Hold this pic');
  await expect.poll(() => current(player(page))).toBeCloseTo(0.5, 1);
  await expect(where).toHaveText('at 0:00.5');

  await tab(page, 'Plan').click();
  await expect(note).toBeHidden();
  await tab(page, 'Results').click();
  await expect(note).toHaveValue('Hold this pic');
  await expect.poll(() => current(player(page))).toBeCloseTo(0.5, 1);
  await expect(where).toHaveText('at 0:00.5');

  await page.getByRole('button', { name: 'Send note' }).click();
  await expect
    .poll(() => last(studio, 'note.add')?.data)
    .toMatchObject({ at_s: Math.round(at * 100) / 100, text: 'Hold this pic' });
  await expect(note).toHaveValue('');
  await page.getByTestId('result-clip-02').click();
  await expect(note).toHaveValue('Louder');
});

test('a note while the agent works says so, and that the agent has it once a wait gave it', async ({
  page,
  studio,
}, testInfo) => {
  studio.mycs('run', 'start', '--title', 'Harbour film', '--size', 'quick');
  addVersion(studio, 'film', 'null');
  await page.goto(`${studio.url}/#/?view=results`);
  await page.getByLabel('What should change?').fill('Make it louder');
  await page.getByRole('button', { name: 'Send note' }).click();

  const line = page.getByTestId('agent-line');
  await expect(line).toHaveText(
    'Your agent is still working. It reads your note at its next step.',
  );
  await line.scrollIntoViewIfNeeded();
  await shot(page, testInfo, 'note-agent-working');

  studio.mycs('wait', '--timeout', '1');

  await expect(line).toContainText('Your agent has it.');
});

test('a job that goes on opens on Now, and names a tab in its address', async ({
  page,
  studio,
}) => {
  await page.goto(studio.url);
  await expect(page.getByTestId('now')).toBeVisible();
  await expect(tab(page, 'Results 2')).toBeVisible();

  await tab(page, 'Results 2').click();
  await expect(page.getByTestId('results')).toContainText('2 of 3 clips are finished');
  await expect(page).toHaveURL(/#\/\?run=r1&view=results$/);
  await page.reload();
  await expect(page.getByTestId('results')).toBeVisible();

  await page.goto(`${studio.url}/#/?run=r1&view=plan`);
  await expect(page.getByTestId('plan')).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId('results')).toBeVisible();
  await page.goForward();
  await expect(page.getByTestId('plan')).toBeVisible();
});

test('every tab and the library are a button and a command', async ({ page, studio }) => {
  await page.goto(studio.url);
  await expect(page.getByTestId('now')).toBeVisible();
  const run = async (title: string) => {
    await page.keyboard.press('ControlOrMeta+k');
    await page.keyboard.type(title);
    await page.keyboard.press('Enter');
  };
  for (const [title, view] of [
    ['Show Results', 'results'],
    ['Show the plan', 'plan'],
    ['Show under the hood', 'centre'],
    ['Show Now', 'now'],
  ] as const) {
    await run(title);
    await expect(page.getByTestId(view)).toBeVisible();
  }
  await run('Play 2 The flat earth');
  await expect(page.getByTestId('result-open').getByRole('heading')).toHaveText('2 The flat earth');

  const library = page.getByRole('banner').getByRole('button', { name: 'Library' });
  await expect(library).toBeInViewport();
  await library.click();
  await expect(page).toHaveURL(/#\/library$/);
  await page.goBack();
  await expect(page.getByTestId('results')).toBeVisible();
});

test('a job with no finished file says so, with a way to Now', async ({ page, studio }) => {
  studio.mycs('run', 'start', '--title', 'Harbour film', '--size', 'quick');
  await page.goto(`${studio.url}/#/?view=results`);
  await expect(page.getByTestId('results-empty')).toContainText('No file is finished yet');
  await page.getByRole('button', { name: 'See the work on Now' }).click();
  await expect(page.getByTestId('now')).toBeVisible();
});

test('a note on a finished job opens it again, and the page gives the line for an agent', async ({
  page,
  studio,
}, testInfo) => {
  endedFilm(studio);
  await page.goto(studio.url);
  await expect(page.getByTestId('results').getByRole('heading', { level: 1 })).toHaveText(
    '1 video is ready to watch',
  );
  await expect(page.getByTestId('agent-line')).toHaveCount(0);

  // The note keeps the time the player is paused at.
  const timeline = page.getByTestId('review-timeline');
  await expect(timeline).toHaveAttribute('aria-valuemax', /^(1|1\.\d+)$/);
  await expect(page.getByTestId('note-where')).toHaveText('on the whole version');
  await timeline.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('note-where')).toHaveText('at 0:00.5');
  await page.getByLabel('What should change?').fill('Hold this picture longer');
  await page.getByRole('button', { name: 'Send note' }).click();

  const line = page.getByTestId('agent-line');
  await expect(line).toContainText('No agent is listening. Paste this to any agent:');
  await expect(page.getByTestId('hand-over')).toHaveText(
    `In the folder ${await projectDir(page, studio)}, the my-creative-studio job “Harbour film” (run r2) has a new note from me. Run "mycs wait --run r2" there, make the change and answer the note, with --run r2 on every mycs command.`,
  );
  await expect(line.getByRole('button', { name: 'Copy' })).toBeVisible();
  await expect(page.getByLabel('What should change?')).toHaveValue('');
  await expect(page.getByTestId('review-notes')).toContainText('Hold this picture longer');
  expect(studio.events().slice(-2)).toMatchObject([
    { type: 'note.add', by: 'user', data: { text: 'Hold this picture longer', at_s: 0.5 } },
    { type: 'run.reopen', by: 'user' },
  ]);
  expect(await overflow(page, 'results')).toBe(0);
  await line.scrollIntoViewIfNeeded();
  await shot(page, testInfo, 'note-nobody');

  // The page stays on Results; Now says why the job goes on.
  await tab(page, 'Now').click();
  const now = page.getByTestId('now');
  await expect(now.getByRole('heading', { level: 1 })).toHaveText('Reopened for your note');
  await expect(page.getByTestId('now-reopened')).toContainText('Hold this picture longer');
  await expect(page.getByTestId('now-reopened')).toContainText('For Film');
  await expect(now.getByTestId('now-news')).toContainText('You opened the job again with a note');
  expect(await overflow(page, 'now')).toBe(0);
  await shot(page, testInfo, 'now-reopened');
});

/*
 * The project folder as the server names it.
 */
async function projectDir(page: Page, studio: Studio): Promise<string> {
  const bootstrap = (await (await page.request.get(`${studio.url}/api/bootstrap`)).json()) as {
    project: { dir: string };
  };
  return bootstrap.project.dir;
}

test('an agent that waits has the note, and its next version takes the place of the old one', async ({
  page,
  studio,
}, testInfo) => {
  test.slow();
  endedFilm(studio);
  const wait = startWait(studio);
  await expect
    .poll(async () => {
      const answer = await page.request.get(`${studio.url}/api/runs/r2/listening`);
      return ((await answer.json()) as { listening: boolean }).listening;
    })
    .toBe(true);
  await page.goto(studio.url);
  const note = page.getByLabel('What should change?');

  await note.fill('Make it louder');
  await page.getByRole('button', { name: 'Send note' }).click();

  await expect(page.getByTestId('agent-line')).toContainText('Your agent has it.');
  await shot(page, testInfo, 'note-heard');
  const heard = JSON.parse(await wait.output()) as { status: string; notes: { note: string }[] };
  expect(heard).toMatchObject({
    status: 'notes',
    notes: [{ deliverable: 'film', version: 1, text: 'Make it louder' }],
  });

  addVersion(studio, 'film', 'drawbox=color=red:t=fill');
  studio.mycs('note', 'reply', heard.notes[0]!.note, 'Raised by 3 dB', '--addressed-in', '2');
  studio.mycs('end');

  const open = page.getByTestId('result-open');
  await expect(open).toContainText('newest version');
  await expect(open.getByRole('button', { name: 'v2' })).toHaveAttribute('aria-pressed', 'true');
  await expect(open.getByTestId('note-answer')).toContainText('Raised by 3 dB');
  await expect(page.getByTestId('agent-line')).toHaveCount(0);
  await open.getByRole('button', { name: 'v1', exact: true }).click();
  await expect(open).toContainText('older version');
});

/*
 * Leaves a `mycs wait` running in the background, as an agent does after the end of a job.
 */
function startWait(studio: Studio): { output: () => Promise<string> } {
  const child: ChildProcess = spawn(studio.bin, ['wait', '--timeout', '120'], studio.shell);
  let out = '';
  child.stdout?.on('data', (chunk: Buffer) => (out += chunk.toString()));
  const exited = once(child, 'exit');
  return {
    output: async () => {
      await exited;
      return out;
    },
  };
}

test('a note on a stopped job is saved, and the page says that a stop is final', async ({
  page,
  studio,
}) => {
  await page.goto(`${studio.url}/#/?view=results`);
  await expect(page.getByTestId('result-open')).toBeVisible();
  studio.mycs('stop', '--by', 'user', '--reason', 'Not needed');

  await page.getByLabel('What should change?').fill('Louder');
  await page.getByRole('button', { name: 'Send note' }).click();

  await expect(page.getByTestId('agent-line')).toContainText('a stop is final');
  expect(last(studio, 'run.reopen')).toBeUndefined();
});

test('a sound plays in Results, and a note keeps its time', async ({ page, studio }, testInfo) => {
  const wav = join(studio.project, 'logo.wav');
  spawnSync('ffmpeg', [
    ...['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=3'],
    wav,
  ]);
  studio.mycs('run', 'start', '--title', 'Sound logo', '--size', 'quick');
  studio.mycs('asset', 'add', wav, '--licence', 'own', '--source', 'made for this test');
  const added = String(last(studio, 'asset.add')!.data['asset']);
  studio.mycs('version', 'add', 'logo', '--asset', added);
  studio.mycs('end');
  await page.goto(studio.url);

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('1 sound is ready to listen to');
  await expect(page.getByTestId('review-timeline')).toHaveAttribute('aria-valuemax', '3');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.getByTestId('note-where')).toContainText('at 0:0');
  await page.getByLabel('What should change?').focus();
  // Writing pauses the sound, so the note is about the moment the user heard.
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await page.getByLabel('What should change?').fill('Softer from here');
  await page.getByRole('button', { name: 'Send note' }).click();

  await expect.poll(() => last(studio, 'note.add')?.data['at_s']).toBeGreaterThan(0);
  expect(await overflow(page, 'results')).toBe(0);
  await shot(page, testInfo, 'results-sound');
});

test('the plan reads as the brief, the parts with their times, and what the job costs', async ({
  page,
  studio,
}, testInfo) => {
  addClipsJob(studio, 30);
  await page.goto(`${studio.url}/#/?run=r2&view=plan`);
  await expect(page.getByTestId('plan-facts')).toHaveText(
    'BudgetFreePlatformsreels, shortsFinished files30 clips',
  );
  await expect(page.getByTestId('block-brief')).toContainText(
    'The best moments of the harbour talk',
  );
  const parts = page.getByTestId('block-plan');
  await expect(parts).toContainText('Harbour moment 30');
  // The page scrolls; the block shows all its rows.
  const cut = await parts.evaluate((block) => {
    const { scrollHeight, clientHeight } = block as unknown as Record<string, number>;
    return scrollHeight! - clientHeight!;
  });
  expect(cut).toBe(0);
  expect(await overflow(page, 'plan')).toBe(0);
  await shot(page, testInfo, 'plan');
});

test('the review room keeps the whole player on the screen with 50 finished files', async ({
  page,
  studio,
}, testInfo) => {
  addClipsJob(studio, 50);
  await page.goto(`${studio.url}/#/?run=r2&view=review`);
  await expect(page.getByTestId('review-room')).toBeVisible();
  await expect
    .poll(() =>
      player(page).evaluate((element) => (element as unknown as { readyState: number }).readyState),
    )
    .toBeGreaterThan(0);

  const width = page.viewportSize()!.width;
  const box = (await page.getByTestId('review-player').boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width);
  // The room is as wide as its pane; only the row of files scrolls.
  const sizes = (await page.evaluate(`(() => {
    const over = (selector) => {
      const element = document.querySelector(selector);
      return element.scrollWidth - element.clientWidth;
    };
    return { pane: over('[data-testid="centre"]'), files: over('[aria-label="Deliverable"]') };
  })()`)) as { pane: number; files: number };
  expect(sizes.pane).toBe(0);
  expect(sizes.files).toBeGreaterThan(0);
  await expect(page.getByTestId('review-player')).toBeInViewport({ ratio: 0.99 });
  await page.getByRole('button', { name: /^clip-50/ }).click();
  await expect(page.getByTestId('review-room')).toContainText('clip-50 v1');
  await shot(page, testInfo, 'review-many');
});
