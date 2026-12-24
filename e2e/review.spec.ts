import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { type Studio, expect, openHood, recordedEvents, test } from './studio.js';

/*
 * The review room (W5, media mode) against the recorded clips run: clip-2 has v1 with two notes
 * from review round 1, both answered and addressed in v2, and the final gate waits in round 2.
 */

const versions = recordedEvents.filter((event) => event.type === 'version.add');
const versionAsset = (deliverable: string, version: number) =>
  versions.find(
    (event) => event.data.deliverable === deliverable && event.data.version === version,
  )!.data.asset as string;
const roundOneNotes = recordedEvents
  .filter((event) => event.type === 'note.add')
  .map((event) => event.data.note as string);

async function openRoom(page: Page, studio: Studio) {
  await openHood(page, studio.url);
  const room = page.getByTestId('review-room');
  await expect(room).toBeVisible();
  return room;
}

const versionButton = (page: Page, name: string) =>
  page.getByRole('group', { name: 'Version' }).getByRole('button', { name, exact: true });

async function runCommand(page: Page, title: string): Promise<void> {
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog');
  await expect(palette).toBeVisible();
  await page.keyboard.type(title);
  await page.keyboard.press('Enter');
  await expect(palette).toHaveCount(0);
}

test('the review room opens on the newest version, with the notes of round 1 and their answers', async ({
  page,
  studio,
}) => {
  const room = await openRoom(page, studio);
  await expect(versionButton(page, 'v2')).toHaveAttribute('aria-pressed', 'true');
  await expect(room.getByTestId('review-player').locator('video')).toHaveAttribute(
    'src',
    new RegExp(`/${versionAsset('clip-2', 2)}\\.mp4#t=0\\.001$`),
  );
  const [late, safe] = roundOneNotes.map((id) => room.getByTestId(`note-${id}`));
  await expect(late!).toContainText('v1 · 0:00.0–0:00.6');
  await expect(late!).toContainText('Start on "nobody", not before it');
  await expect(late!.getByTestId('note-answer')).toHaveText(
    'agent: v2 starts on "nobody", 0.4 s later',
  );
  await expect(late!.locator('.chip')).toHaveText('addressed in v2');
  await expect(safe!).toContainText('v1 · 0:02.5 · region');
  await expect(safe!.getByTestId('note-answer')).toHaveText(
    'agent: Captions moved up into the safe zone',
  );
  await expect(room.getByTestId('review-round')).toContainText('Round 2 · 0 notes pinned');
});

test('a tap on the video pins a note at that time as the user, and the agent reply shows under it', async ({
  page,
  studio,
  isMobile,
}) => {
  const room = await openRoom(page, studio);
  const hit = room.getByTestId('review-hit');
  if (isMobile) await hit.tap();
  else await hit.click();
  const form = room.getByTestId('note-form');
  await expect(form).toContainText('at 0:00.0');
  await form.getByLabel('Note for the agent').fill('Hold the last word a beat longer');
  await form.getByRole('button', { name: 'Pin note' }).click();
  await expect(form).toHaveCount(0);

  const added = studio.events().at(-1)!;
  expect(added).toMatchObject({
    by: 'user',
    type: 'note.add',
    data: { asset: versionAsset('clip-2', 2), at_s: 0, text: 'Hold the last word a beat longer' },
  });
  expect(added.data).not.toHaveProperty('region');
  const note = room.getByTestId(`note-${added.data.note as string}`);
  await expect(note).toContainText('v2 · 0:00.0');
  await expect(note.locator('.chip')).toHaveText('waits for an answer');
  await expect(room.getByTestId('pin-1')).toBeVisible();
  await expect(room.getByTestId('review-round')).toContainText('Round 2 · 1 note pinned');

  // The agent answers from the CLI; the answer shows under the note without a reload.
  studio.mycs('note', 'reply', added.data.note as string, 'The last word now holds 0.5 s');
  await expect(note.getByTestId('note-answer')).toHaveText('agent: The last word now holds 0.5 s');
  await expect(note.locator('.chip')).toHaveText('answered');
});

/*
 * The box of the hit layer once the layout settled: the player takes the size of its video when
 * the video metadata loads, so a box read before that is in the wrong place. Waits for the
 * metadata, then for two reads a frame apart that match.
 */
async function settledBox(page: Page, room: ReturnType<Page['getByTestId']>) {
  await expect
    .poll(() =>
      room
        .getByTestId('review-player')
        .locator('video')
        .first()
        .evaluate((video) => (video as unknown as { readyState: number }).readyState),
    )
    .toBeGreaterThanOrEqual(1);
  const hit = room.getByTestId('review-hit');
  let box = await hit.boundingBox();
  for (;;) {
    await page.evaluate('new Promise((resolve) => requestAnimationFrame(resolve))');
    const next = await hit.boundingBox();
    if (box !== null && next !== null && JSON.stringify(box) === JSON.stringify(next)) return next;
    box = next;
  }
}

test('a drag on the video pins a note to a region of the frame', async ({ page, studio }) => {
  const room = await openRoom(page, studio);
  const box = await settledBox(page, room);
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.6);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.8, { steps: 4 });
  await page.mouse.up();
  const form = room.getByTestId('note-form');
  await expect(form).toContainText('at 0:00.0 · region');
  await form.getByLabel('Note for the agent').fill('Too busy down here');
  await form.getByLabel('Note for the agent').press('ControlOrMeta+Enter');
  await expect(form).toHaveCount(0);
  const region = studio.events().at(-1)!.data.region as Record<string, number>;
  expect(region.x).toBeCloseTo(0.2, 1);
  expect(region.y).toBeCloseTo(0.6, 1);
  expect(region.w).toBeCloseTo(0.6, 1);
  expect(region.h).toBeCloseTo(0.2, 1);
});

test('V and the palette switch versions; a click on a note shows its version', async ({
  page,
  studio,
}) => {
  const room = await openRoom(page, studio);
  const video = room.getByTestId('review-player').locator('video');
  await page.keyboard.press('v');
  await expect(versionButton(page, 'v1')).toHaveAttribute('aria-pressed', 'true');
  await expect(video).toHaveAttribute('src', new RegExp(`/${versionAsset('clip-2', 1)}\\.mp4`));
  // The notes on v1 show their pins on its timeline.
  await expect(room.getByTestId('pin-1')).toBeVisible();
  await expect(room.getByTestId('pin-2')).toBeVisible();
  await runCommand(page, 'Show clip-2 v2');
  await expect(versionButton(page, 'v2')).toHaveAttribute('aria-pressed', 'true');
  await expect(room.getByTestId('pin-1')).toHaveCount(0);
  await runCommand(page, 'Show clip-1 v1');
  await expect(room.getByRole('group', { name: 'Deliverable' })).toBeVisible();
  await expect(
    room.getByRole('group', { name: 'Deliverable' }).getByRole('button', { name: 'clip-1' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(video).toHaveAttribute('src', new RegExp(`/${versionAsset('clip-1', 1)}\\.mp4`));
  await runCommand(page, 'Show clip-2 v2');
  await room
    .getByTestId(`note-${roundOneNotes[1]!}`)
    .getByRole('button', { name: /^Show note 2 on v1/ })
    .click();
  await expect(versionButton(page, 'v1')).toHaveAttribute('aria-pressed', 'true');
});

test('a desktop compares v2 with v1 as a wipe or side by side; a phone compares with a wipe', async ({
  page,
  studio,
  isMobile,
}, testInfo) => {
  const room = await openRoom(page, studio);
  const compare = room.getByRole('group', { name: 'Compare' });
  if (isMobile) {
    // A touch screen at 390 px: One and Wipe, no side by side.
    await expect(compare.getByRole('button')).toHaveText(['One', 'Wipe']);
    await compare.getByRole('button', { name: 'Wipe' }).tap();
    await expect(compare.getByRole('button', { name: 'Wipe' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(room.locator('.rv-wipe video')).toHaveAttribute(
      'src',
      new RegExp(`/${versionAsset('clip-2', 1)}\\.mp4`),
    );
    const slider = room.getByRole('slider', { name: 'Wipe position' });
    await expect(slider).toBeInViewport();
    // A tap a quarter of the way along the slider moves the wipe there.
    const box = (await slider.boundingBox())!;
    await page.touchscreen.tap(box.x + box.width * 0.25, box.y + box.height / 2);
    const value = Number(await slider.inputValue());
    expect(value).toBeGreaterThan(15);
    expect(value).toBeLessThan(35);
    await expect(room.locator('.rv-wipe')).toHaveAttribute(
      'style',
      `clip-path: inset(0px ${100 - value}% 0px 0px);`,
    );
    await page.screenshot({ path: testInfo.outputPath('phone-wipe.png') });
    await page.keyboard.press('ControlOrMeta+k');
    await page.keyboard.type('Compare: side by side');
    await expect(page.getByRole('dialog')).toContainText('Needs a wider screen; use the wipe');
    return;
  }
  await compare.getByRole('button', { name: 'Side by side' }).click();
  const before = room.getByTestId('review-before');
  await expect(before.locator('video')).toHaveAttribute(
    'src',
    new RegExp(`/${versionAsset('clip-2', 1)}\\.mp4`),
  );
  await expect(before).toContainText('v1');
  await runCommand(page, 'Compare: wipe over the version before');
  await expect(before).toHaveCount(0);
  await expect(room.getByRole('slider', { name: 'Wipe position' })).toBeVisible();
  await expect(room.locator('.rv-wipe video')).toHaveAttribute(
    'src',
    new RegExp(`/${versionAsset('clip-2', 1)}\\.mp4`),
  );
});

test('the details show the check diff of v2 against v1 and the promise against delivered', async ({
  page,
  studio,
  isMobile,
}) => {
  await openRoom(page, studio);
  if (isMobile) await page.getByRole('button', { name: 'Show or hide details' }).click();
  const diff = page.getByTestId('check-diff');
  await expect(diff.locator('.lbl')).toHaveText('Check diff · clip-2 v1 → v2');
  const row = (name: string) => diff.locator(`li:has(b:text-is("${name}"))`);
  await expect(row('captions')).toContainText('fixed');
  await expect(row('captions')).toContainText('v1 fail → v2 pass');
  await expect(row('reviewer').locator('.chip')).toHaveText('still not run');
  await expect(row('reviewer')).toContainText('v1 not run → v2 not run');
  await expect(row('duration')).toContainText('still passing');
  // Broken, failing and not run checks come first.
  await expect(diff.locator('li').first()).toHaveAttribute('data-change', 'still_not_run');

  const promise = page.getByTestId('promise');
  await expect(promise.getByTestId('promise-clip-1-reels').locator('.chip')).toHaveText(
    'delivered',
  );
  await expect(promise.getByTestId('promise-clip-2-reels').locator('.chip')).toHaveText('finished');
  // The run is at review rounds: what has no version yet is pending, not missing.
  await expect(promise.getByTestId('promise-clip-3-reels').locator('.chip')).toHaveText('pending');
  await expect(promise.getByTestId('promise-clip-3-reels').locator('.chip')).toHaveAttribute(
    'data-tone',
    'neutral',
  );
  await expect(promise.getByTestId('promise-clip-1-reels')).toContainText(
    'Delivered: deliver/reels/clip-1.mp4',
  );
  await expect(promise.getByTestId('promise-clip-2-reels')).toContainText(
    /Finished: v2.* not exported for reels/,
  );
  await expect(promise.getByTestId('promise-clip-3-reels')).toContainText('No version yet');
});

test('the dock offers the pinned notes from any view, and sends them as the user', async ({
  page,
  studio,
  isMobile,
}) => {
  const room = await openRoom(page, studio);
  const dock = page.getByTestId('gate-banner');
  const send = dock.getByTestId('dock-send-notes');
  await expect(send).toHaveCount(0);
  await page.keyboard.press('p');
  await room.getByLabel('Note for the agent').fill('Hold the last frame longer');
  await room.getByRole('button', { name: 'Pin note' }).click();
  await expect(room.getByTestId('note-form')).toHaveCount(0);
  // Away from the room, in another stage and mode, the dock still counts the note.
  await page
    .getByTestId('stages')
    .getByRole('button', { name: /^Production/ })
    .click();
  await expect(room).toHaveCount(0);
  await expect(send).toHaveText(/^Send 1 pinned note/);
  await expect(send).toBeEnabled();
  await expect(send).toHaveAttribute('aria-keyshortcuts', 'S');
  // A phone taps the button; a desktop presses its key, S.
  if (isMobile) await send.tap();
  else await page.keyboard.press('s');
  await expect(dock).toHaveCount(0);
  expect(studio.events().at(-1)).toMatchObject({
    by: 'user',
    type: 'gate.resolve',
    data: { gate: 'final', answer: 'notes', note: '1 pinned note' },
  });
});

test('Send notes answers the final gate with notes, as the user', async ({ page, studio }) => {
  const room = await openRoom(page, studio);
  const round = room.getByTestId('review-round');
  await expect(round.getByRole('button', { name: 'Send 0 notes' })).toBeDisabled();
  for (const text of ['End on the question', 'Cut the cough']) {
    await page.keyboard.press('p');
    await room.getByLabel('Note for the agent').fill(text);
    await room.getByRole('button', { name: 'Pin note' }).click();
    await expect(room.getByTestId('note-form')).toHaveCount(0);
  }
  // Send waits for the last note to reach the page, so the answer counts both.
  await round.getByRole('button', { name: /^Send \d+ notes?$/ }).click();
  await expect(page.getByTestId('gate-banner')).toHaveCount(0);
  expect(studio.events().at(-1)).toMatchObject({
    by: 'user',
    type: 'gate.resolve',
    data: { gate: 'final', answer: 'notes', note: '2 pinned notes' },
  });
});

test('the final gate suggests accepting the check that did not run, says why, and keeps Approve', async ({
  page,
  studio,
}) => {
  await openRoom(page, studio);
  const dock = page.getByTestId('gate-banner');
  // Approve alone would pass the gate with the reviewer still blocking delivery.
  const primary = dock.locator('.btn.primary');
  await expect(primary).toHaveCount(1);
  await expect(primary).toHaveText(/^Accept missing checks/);
  await expect(dock.getByTestId('gate-advice')).toHaveText(
    '1 check did not run: approve alone keeps delivery blocked; “Accept missing checks” lets it ship.',
  );
  const approve = dock.getByRole('button', { name: 'Approve', exact: true });
  await expect(approve).toBeEnabled();
  await approve.click();
  await expect(dock).toHaveCount(0);
  expect(studio.events().at(-1)).toMatchObject({
    by: 'user',
    type: 'gate.resolve',
    data: { gate: 'final', answer: 'approve' },
  });
});

test('the final gate screen shows one primary colour: Send with no pinned note looks like a plain button', async ({
  page,
  studio,
}) => {
  await openRoom(page, studio);
  const send = page.getByTestId('review-round').getByRole('button', { name: /^Send 0 notes/ });
  await expect(send).toBeDisabled();
  const colours = (await page.evaluate(BUTTON_COLOURS)) as {
    primaries: string[];
    send: string;
    approve: string;
  };
  // Every primary that can act has the same colour.
  expect(colours.primaries).toHaveLength(1);
  // A primary that cannot act has the colour of the gate bar's plain Approve.
  expect(colours.send).toBe(colours.approve);
});

/*
 * The background colours of the shown primary buttons that can act (each colour once), of the
 * round's Send and of the gate bar's Approve. Browser code goes in as text, because the repo
 * type-checks without the DOM library.
 */
const BUTTON_COLOURS = `(() => {
  const colour = (button) => getComputedStyle(button).backgroundColor;
  const shown = [...document.querySelectorAll('.btn.primary:not(:disabled)')].filter(
    (button) => button.offsetParent !== null,
  );
  const approve = [...document.querySelectorAll('[data-testid="gate-banner"] .btn')].find(
    (button) => button.textContent.trim() === 'Approve',
  );
  return {
    primaries: [...new Set(shown.map(colour))],
    send: colour(document.querySelector('[data-testid="review-round"] .btn')),
    approve: colour(approve),
  };
})()`;

test('the deliverable tabs keep the order of the plan, not the order the versions came in', async ({
  page,
  studio,
}) => {
  // A second run of the project: the plan names clip-1, clip-2, clip-3; the agent makes clip-3
  // first.
  studio.mycs(
    ...['run', 'start', '--title', 'Map clips', '--size', 'quick', '--budget', '0'],
    ...['--gates', 'steer', '--by', 'user'],
  );
  studio.mycs('stage', 'W2');
  const row = (n: number) => ({
    id: `clip-${n}`,
    title: `Clip ${n}`,
    in_s: n,
    out_s: n + 1,
    hook: 'A hook',
    why: 'A reason',
  });
  const sources = join(studio.project, 'sources');
  mkdirSync(sources, { recursive: true });
  const plan = join(sources, 'plan.json');
  writeFileSync(plan, JSON.stringify({ rows: [row(1), row(2), row(3)] }));
  studio.mycs('doc', 'put', 'storyboard', 'plan', '--file', plan);
  studio.mycs('gate', 'open', 'storyboard', '--title', 'Approve the plan?');
  studio.mycs('gate', 'resolve', 'storyboard', 'approve', '--by', 'user');
  studio.mycs('stage', 'W3');
  for (const n of [3, 1, 2]) {
    const file = join(sources, `clip-${n}.txt`);
    writeFileSync(file, `clip ${n}`);
    studio.mycs('asset', 'add', file, '--licence', 'CC0-1.0', '--source', 'made here');
    const records = readFileSync(
      join(studio.project, '.my-creative-studio', 'assets.jsonl'),
      'utf8',
    )
      .trim()
      .split('\n');
    const asset = (JSON.parse(records.at(-1)!) as { id: string }).id;
    studio.mycs('version', 'add', `clip-${n}`, '--asset', asset);
  }

  await page.goto(`${studio.url}/#/?run=r2&view=review`);
  const tabs = page.getByRole('group', { name: 'Deliverable' }).getByRole('button');
  await expect(tabs).toHaveText(['clip-1', 'clip-2', 'clip-3']);
});
