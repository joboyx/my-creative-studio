import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Locator, Page, TestInfo } from '@playwright/test';
import {
  type Studio,
  expect,
  openHood,
  recordedAssets,
  recordedEvents,
  serve,
  test,
  watchProblems,
} from './studio.js';

/*
 * The run page against the recorded clips run, at the phone and the desktop size. The run ends
 * in Review rounds (W5) with the final gate open, the versions made in Production and Post, and
 * the plan changed after the user approved it; see fixtures/record.mjs for every step.
 */

const takes = recordedEvents.filter((event) => event.type === 'asset.add' && 'slot' in event.data);
const takeOf = (slot: string, n: number) =>
  takes.filter((event) => event.data.slot === slot)[n - 1]!.data.asset as string;

async function open(page: Page, studio: Studio): Promise<void> {
  await openHood(page, studio.url);
  await expect(page.getByTestId('gate-banner')).toBeVisible();
}

/*
 * A version file that changed on disk after the run recorded it is never shown at the final
 * gate, and a pass on it is refused: the user approves only the bytes that would ship. The server
 * answers 409 for that file, which the browser logs, so this test watches its own page and
 * expects exactly those lines.
 */
test('the final gate says a version changed on disk, does not show it, and refuses the pass', async ({
  context,
  studio,
}) => {
  const page = await context.newPage();
  const problems = await watchProblems(page);
  const version = recordedEvents.find(
    (event) =>
      event.type === 'version.add' &&
      event.data['deliverable'] === 'clip-2' &&
      event.data['version'] === 2,
  )!;
  const record = recordedAssets.find((asset) => asset.id === version.data['asset'])!;
  appendFileSync(join(studio.project, record.path), 'other bytes under the recorded name');

  await open(page, studio);
  await modeButton(page, 'Document').click();
  const decision = page.getByTestId('gate-decision');
  const clip2 = decision.getByTestId('deliverable-clip-2');
  await expect(clip2.getByTestId('file-changed')).toContainText(
    'This file changed on disk after the run recorded it',
  );
  await expect(clip2.locator('video')).toHaveCount(0);
  // The other version is still the recorded file, so it plays.
  await expect(decision.getByTestId('deliverable-clip-1').locator('video')).toHaveCount(1);
  const answers = () => studio.events().filter((event) => event.type === 'gate.resolve').length;
  const before = answers();
  await decision.getByRole('button', { name: 'Accept missing checks' }).click();

  await expect(decision).toContainText(`The file of ${record.id} (${record.path}) changed`);
  expect(answers(), 'gate answers recorded').toBe(before);
  expect(
    problems.filter((line) => !line.includes('status of 409 (Conflict)')),
    'page errors, console errors and CSP violations other than the refused file',
  ).toEqual([]);
  await page.close();
});

async function stage(page: Page, name: RegExp): Promise<void> {
  await page.getByTestId('stages').getByRole('button', { name }).click();
}

function modeButton(page: Page, name: 'Document' | 'Media') {
  return page.getByRole('group', { name: 'Centre mode' }).getByRole('button', { name });
}

/*
 * A video that shows a frame of its own clip before it plays: no poster image (such as a
 * contact sheet, letterboxed in the player), and the browser read a 9:16 frame from the file
 * through /media/. Browser code goes in as text, because the repo type-checks without the DOM
 * library.
 */
async function expectClipFrame(video: Locator): Promise<void> {
  await expect(video).not.toHaveAttribute('poster');
  const size = () =>
    video.evaluate((element) => {
      const v = element as unknown as {
        readyState: number;
        videoWidth: number;
        videoHeight: number;
      };
      return v.readyState >= 1 ? v.videoHeight / v.videoWidth : 0;
    });
  await expect.poll(size).toBeCloseTo(16 / 9, 2);
}

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  const path = testInfo.outputPath(`${name}-${testInfo.project.name}.png`);
  // The page's short fades end first, so a shot never catches a frame mid-way.
  await page.screenshot({ path, animations: 'disabled' });
  await testInfo.attach(name, { path, contentType: 'image/png' });
}

test('opens the newest run at its current stage with the waiting gate', async ({
  page,
  studio,
}) => {
  await open(page, studio);
  await expect(page.locator('.top .proj')).toHaveText('project / Lecture clips');
  await expect(page.getByTestId('gate-banner')).toContainText('Ship the clips?');
  await expect(page.locator('.chead h2')).toHaveText('W5 Review rounds');
  // Review rounds opens in media mode, the review room; document mode shows the gate's decision.
  await expect(page.getByTestId('review-room')).toBeVisible();
  await modeButton(page, 'Document').click();
  await expect(page.getByTestId('gate-decision')).toContainText('Ship the clips?');
  await expect(page.getByTestId('stages').getByRole('button', { name: /^Concept/ })).toHaveClass(
    /signed/,
  );
  // The ring beside the spend is the spend meter: it has a name and the same tooltip.
  const spend = page.getByRole('img', {
    name: /^Spend: \$\d+\.\d\d settled, \$\d+\.\d\d reserved/,
  });
  await expect(spend).toBeVisible();
  await expect(spend).toHaveAttribute('title', /^Spend: \$\d+\.\d\d settled/);
});

test('the stage list and the details say the same about a stage, and name only opened gates', async ({
  page,
  studio,
  isMobile,
}) => {
  await open(page, studio);
  const stages = page.getByTestId('stages');
  const details = page.getByTestId('inspector');
  const value = (term: string) => details.locator(`dt:text-is("${term}") + dd`);
  /*
   * Production closes with pilot-take by the rules: it passed on its own (auto), but the run
   * never opened that gate, so the details name none.
   */
  for (const [name, status, state, gate] of [
    [/^Production/, 'signed', /^passed without asking$/, 'none'],
    // The version gate is auto on Checkpoints: the studio passed it with no gate opened.
    [/^Post/, 'signed', /^signed off \d\d:\d\d by studio$/, 'none'],
    [/^Pre-production/, 'signed', /^signed off \d\d:\d\d by you$/, 'storyboard'],
    [/^Review rounds/, 'waiting', /^waits on you$/, 'final'],
  ] as const) {
    await stage(page, name);
    const row = stages.getByRole('button', { name });
    await expect(row).toHaveClass(new RegExp(`\\b${status}\\b`));
    const title = (await row.getAttribute('title')) ?? '';
    expect(title.slice(title.indexOf(': ') + 2)).toMatch(state);
    if (isMobile) await page.getByRole('button', { name: 'Show or hide details' }).click();
    await expect(value('State')).toHaveText(state);
    await expect(value('Gate')).toHaveText(gate);
    if (isMobile) await details.getByRole('button', { name: 'Close' }).click();
  }

  // The user answers the final gate, and the agent goes on through Delivery to the wrap.
  await page
    .getByTestId('gate-banner')
    .getByRole('button', { name: /^Accept missing checks/ })
    .click();
  await expect(page.getByTestId('gate-banner')).toHaveCount(0);
  studio.mycs('stage', 'W6');
  studio.mycs('stage', 'W7', '--nothing-to-show', 'The files ship later');
  const delivery = stages.getByRole('button', { name: /^Delivery/ });
  await expect(delivery).toHaveClass(/\bdone\b/);
  await stage(page, /^Delivery/);
  await expect(delivery).toHaveAttribute('title', 'W6 Delivery: done');
  if (isMobile) await page.getByRole('button', { name: 'Show or hide details' }).click();
  await expect(value('State')).toHaveText('done');
  await expect(value('Gate')).toHaveText('none');
  // A done stage shows a tick, as a signed one does, never an empty ring.
  for (const row of [delivery, stages.getByRole('button', { name: /^Review rounds/ })]) {
    const tick = await row.locator('.m').evaluate(
      (mark) =>
        (
          globalThis as unknown as {
            getComputedStyle: (node: unknown, pseudo: string) => { content: string };
          }
        ).getComputedStyle(mark, '::after').content,
    );
    expect(tick).toBe('""');
  }
});

test('the stage list follows the run, with the final gate where it was asked', async ({
  page,
  studio,
  isMobile,
}) => {
  await open(page, studio);
  const stages = page.getByTestId('stages');
  // The run entered every stage up to Review rounds, where the final gate waits.
  for (const stage of ['W0', 'W1', 'W2', 'W3', 'W4']) {
    await expect(stages.locator(`[data-stage="${stage}"]`)).not.toHaveClass(/\bskipped\b/);
  }
  await expect(stages.locator('[data-stage="W5"]')).toHaveClass(/\bwaiting\b/);
  await expect(stages.locator('[data-stage="W6"]')).toHaveClass(/\btodo\b/);
  if (!isMobile) {
    // The phone list is one row with no gate lines.
    await expect(stages.locator('[data-stage="W5"] + .sub')).toHaveText('Gate · final');
    await expect(stages.locator('[data-stage="W6"] + .sub')).toHaveCount(0);
  }
});

test('the final gate shows each deliverable playing in place, its checks and blockers, and answers there', async ({
  page,
  studio,
  isMobile,
}, testInfo) => {
  await open(page, studio);
  const height = page.viewportSize()!.height;
  if (isMobile) {
    // The page opens on the review room: on a phone the clip starts above the fold.
    const video = (await page.getByTestId('review-player').locator('video').boundingBox())!;
    expect(video.y, 'top of the clip').toBeLessThan(height * 0.6);
  }
  await modeButton(page, 'Document').click();
  const decision = page.getByTestId('gate-decision');
  await expect(decision).toContainText('Ship the clips?');
  const banner = page.getByTestId('gate-banner');
  const detail = [
    'clip-1 v1, delivered to reels',
    'clip-2 v2, both notes addressed',
    'No reviewer for clip-2: it ships only with accept-not-run',
  ];
  // The gate detail shows one line per item, in the centre at both sizes.
  await expect(decision.getByTestId('gate-detail').locator('li')).toHaveText(detail);
  if (isMobile) {
    // On a phone the bar has only the question and the answers.
    await expect(banner.getByTestId('gate-detail')).toBeHidden();
    await expect(banner.getByText(/asked \d\d:\d\d/)).toBeHidden();
    const bar = (await banner.boundingBox())!;
    expect(bar.height, 'gate bar height').toBeLessThanOrEqual(height * 0.2);
  } else {
    await expect(banner.getByTestId('gate-detail').locator('li')).toHaveText(detail);
  }
  const cards = decision.getByTestId('deliverables').getByRole('article');
  await expect(cards).toHaveCount(2);
  const clip1 = decision.getByTestId('deliverable-clip-1');
  const clip2 = decision.getByTestId('deliverable-clip-2');
  await expect(clip1.locator('.row')).toHaveText('clip-1v1 · 6.0 s');
  await expect(clip1).toContainText('duration · pass');
  await expect(clip1).toContainText('reviewer · pass');
  await expect(clip1.locator('.vfree')).toHaveText('Nothing blocks it.');
  // Round 2 replaced clip-2 v1: v2 passes the caption check, and only the reviewer did not run.
  await expect(clip2.locator('.row')).toHaveText('clip-2v2 · 5.1 s');
  await expect(clip2.locator('.vblocks li')).toHaveText([
    'reviewer did not run (No reviewer is set up): “Accept missing checks” ships it without this check.',
  ]);
  // The latest version plays in place, opens on a frame of the clip itself, and fits the screen.
  const viewport = page.viewportSize()!;
  for (const [card, mid] of [
    [clip1, '3'],
    [clip2, '2.55'],
  ] as const) {
    const video = card.locator('video');
    await expect(video).toHaveAttribute(
      'src',
      new RegExp(`^/media/assets/video\\.edit/.*#t=${mid}$`),
    );
    await expect(video).toHaveAttribute('controls', '');
    await expectClipFrame(video);
    const box = (await video.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    expect(box.height).toBeLessThanOrEqual(viewport.height * 0.6);
  }
  // The plan changed after the user approved it: the gate says so.
  await expect(decision.getByTestId('approval-changes')).toContainText(
    'Clips plan changed after your storyboard answer',
  );
  await shot(page, testInfo, 'final-gate');

  // The answer names the last event the page showed, so the server can tell what the user saw.
  const shown = studio.events().at(-1)!.id;
  const sent = page.waitForRequest((request) => request.url().endsWith('/gates/final'));
  await decision.getByRole('button', { name: 'Accept missing checks' }).click();
  expect((await sent).postDataJSON()).toMatchObject({ answer: 'accept-not-run', seen: shown });
  await expect(page.getByTestId('gate-banner')).toHaveCount(0);
  await expect(page.getByTestId('gate-decision')).toHaveCount(0);
  expect(studio.events().at(-1)).toMatchObject({
    by: 'user',
    type: 'gate.resolve',
    data: { gate: 'final', answer: 'accept-not-run' },
  });
});

test('a plan changed after the user approved it is marked, with its rows before and after', async ({
  page,
  studio,
}, testInfo) => {
  await open(page, studio);
  await modeButton(page, 'Document').click();
  await page
    .getByTestId('approval-changes')
    .getByRole('button', { name: 'Show changes in Pre-production' })
    .click();
  await expect(page.locator('.chead h2')).toHaveText('W2 Pre-production');
  await expect(modeButton(page, 'Document')).toHaveAttribute('aria-pressed', 'true');
  const gate = page.getByTestId('centre').getByTestId('inline-gate');
  await expect(gate).toContainText(/approved \d\d:\d\d/);
  await expect(gate).toContainText('changed after you approved');
  await gate.getByRole('button', { name: 'Show changes' }).click();
  const change = page.getByTestId('change-plan');
  await expect(change).toBeInViewport();
  await expect(page.getByTestId('block-plan')).toHaveClass(/\bchanged\b/);
  await expect(change.locator('.rd')).toHaveCount(1);
  await expect(change.locator('.rd')).toContainText('clip-2 · The flat earth');
  await expect(change.locator('.rf s')).toHaveText('0:12.0–0:19.0 · 7.0 s');
  await expect(change.locator('.rf > span.num')).toHaveText('→ 0:13.0–0:18.5 · 5.5 s');
  await expect(page.getByTestId('block-plan')).toBeInViewport({ ratio: 0.5 });
  await shot(page, testInfo, 'changed-plan');
});

test('media mode shows the takes of the whole run, or of the stage only', async ({
  page,
  studio,
}) => {
  await open(page, studio);
  // Post made versions only, no takes.
  await stage(page, /^Post/);
  const centre = page.getByTestId('centre');
  await expect(modeButton(page, 'Media')).toHaveAttribute('aria-pressed', 'true');
  await expect(centre).toContainText('2 slots · 3 takes · whole run');
  await centre.getByRole('button', { name: 'This stage only' }).click();
  await expect(centre).toContainText('No takes were made in this stage.');
  await centre.getByRole('button', { name: 'This stage only' }).click();
  await expect(centre).toContainText('2 slots · 3 takes · whole run');
});

test('the feed bar never draws its text, scrubber and controls over each other', async ({
  page,
  studio,
}) => {
  await open(page, studio);
  const feed = page.getByTestId('feed');
  const parts = [
    feed.getByRole('button', { name: /^Feed/ }),
    feed.getByRole('slider'),
    feed.locator('.who'),
    feed.locator('.when'),
    feed.locator('.controls'),
  ];
  const boxes: { x: number; y: number; width: number; height: number }[] = [];
  for (const part of parts) {
    if (!(await part.isVisible())) continue;
    const box = await part.boundingBox();
    if (box !== null) boxes.push(box);
  }
  expect(boxes.length).toBeGreaterThanOrEqual(4);
  for (const [i, a] of boxes.entries()) {
    for (const b of boxes.slice(i + 1)) {
      const overlap =
        a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
      expect(overlap, `${JSON.stringify(a)} overlaps ${JSON.stringify(b)}`).toBe(false);
    }
  }
});

test('document mode draws the composed blocks, the html block in a sandboxed frame', async ({
  page,
  studio,
}, testInfo) => {
  await open(page, studio);
  await stage(page, /^Brief/);
  await expect(page.getByTestId('block-brief')).toContainText(
    'Three vertical clips from a public lecture on the history of maps.',
  );
  await expect(page.getByTestId('block-brief')).toContainText('Burn captions into the clips?');

  await stage(page, /^Pre-production/);
  const centre = page.getByTestId('centre');
  await expect(modeButton(page, 'Document')).toHaveAttribute('aria-pressed', 'true');
  const plan = page.getByTestId('block-plan');
  // The latest plan: c2 was cut shorter after the approval.
  await expect(plan).toContainText('3 clips · 17.5 s');
  await expect(plan).toContainText('0:02.0–0:08.0 · 6.0 s');
  await expect(plan).toContainText('Why are there dragons here?');
  const card = page.getByTestId('block-captions');
  await expect(card.getByRole('table')).toContainText('one line, lower third');
  // Raw HTML in Markdown stays text: the script line shows and never runs.
  await expect(card).toContainText('<script>alert("not run")</script>');
  const frame = page.getByTestId('block-timeline').locator('iframe');
  await expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
  await expect(frame).toHaveAttribute('src', '/frame/r1/timeline');
  // The frame script runs, with an opaque origin: it cannot reach the page or the API.
  await expect(page.frameLocator('[data-testid="block-timeline"] iframe').locator('#o')).toHaveText(
    'origin: null',
  );
  await expect(centre.getByTestId('inline-gate')).toContainText('Gate · storyboard');
  await shot(page, testInfo, 'document');
});

test('media mode shows the batch board: one column per slot, pick and reject states', async ({
  page,
  studio,
  isMobile,
}, testInfo) => {
  await open(page, studio);
  await stage(page, /^Production/);
  const centre = page.getByTestId('centre');
  await expect(modeButton(page, 'Media')).toHaveAttribute('aria-pressed', 'true');
  // The run follows the clips workflow: the chip names its layout once the server serves the
  // workflow definitions, else the mode.
  const { workflows } = (await (await page.request.get(`${studio.url}/api/bootstrap`)).json()) as {
    workflows: Record<string, { layout?: string }>;
  };
  await expect(page.locator('.chead .chip.shape')).toHaveText(workflows.clips?.layout ?? 'media');
  // clip-3 of the plan has no take yet, so the board has no column for it.
  await expect(centre).toContainText('2 slots · 3 takes');
  for (const slot of ['clip-1', 'clip-2']) {
    await expect(centre.getByRole('region', { name: `Slot ${slot}` })).toBeVisible();
  }
  const picked = page.getByTestId(`take-${takeOf('clip-1', 1)}`);
  // Review round 2 replaced clip-2's first take; the agent has not picked the new one.
  const rejected = page.getByTestId(`take-${takeOf('clip-2', 1)}`);
  const draft = page.getByTestId(`take-${takeOf('clip-2', 2)}`);
  await expect(picked.locator('.cap .chip')).toHaveText('picked');
  await expect(picked).toContainText('duration · pass');
  await expect(picked).toContainText('reviewer · pass');
  await expect(rejected.locator('.cap .chip')).toHaveText('rejected');
  await expect(rejected).toHaveClass(/rejected/);
  await expect(rejected).toContainText('captions · fail');
  await expect(draft).toContainText('reviewer · not run');
  await expect(draft.locator('.cap .chip')).toHaveText('draft');
  // The take file loads through /media/ and opens on the middle of the 6 s take.
  const video = picked.locator('video');
  await expect(video).toHaveAttribute('src', /^\/media\/assets\/video\.edit\/.*#t=3$/);
  await expectClipFrame(video);

  await centre.getByRole('button', { name: 'Safe zones' }).click();
  await expect(picked.locator('.safe')).toHaveCount(1);
  await shot(page, testInfo, 'media');

  await picked.getByRole('button', { name: 'take 1' }).click();
  // On a phone the take goes on stage; its details open on request.
  if (isMobile) await page.getByRole('button', { name: 'Show or hide details' }).click();
  await expect(page.getByText('Made from', { exact: true })).toBeVisible();
  // The contact sheet of the take shows in the details, loaded through /media/.
  const sheet = page.getByTestId('contact-sheet').locator('img');
  await expect(sheet).toHaveAttribute('src', /^\/media\/assets\/frames\.contact\//);
  await expect
    .poll(() =>
      sheet.evaluate((element) => (element as unknown as { naturalWidth: number }).naturalWidth),
    )
    .toBeGreaterThan(0);
});

test('the take on stage fills the stage, and L and H step from it through the filmstrip', async ({
  page,
  studio,
  isMobile,
}) => {
  await open(page, studio);
  await stage(page, /^Production/);
  const spot = page.getByTestId('spotlight');
  const on = page.locator('.tk.on');
  const caption = spot.locator('.spot-cap');
  // The picked take is on stage until the user picks another.
  await expect(on).toHaveAttribute('data-testid', `take-${takeOf('clip-1', 1)}`);
  await expect(caption).toContainText('clip-1take 1picked');
  if (!isMobile) {
    // The media gets the stage: the stage takes most of the centre, the 9:16 take its height.
    const box = async (selector: string) => (await page.locator(selector).boundingBox())!;
    const centre = await box('.centre');
    const media = await box('.spot-media');
    const frame = await box('.spot-frame');
    expect(media.height / centre.height, 'stage share of the centre').toBeGreaterThanOrEqual(0.65);
    expect(frame.height / media.height, 'take share of the stage').toBeGreaterThanOrEqual(0.9);
  }
  // The first L moves on from the take on stage, never to it.
  await page.keyboard.press('l');
  await expect(on).toHaveAttribute('data-testid', `take-${takeOf('clip-2', 1)}`);
  await expect(caption).toContainText('clip-2take 1rejected');
  await page.keyboard.press('l');
  await expect(on).toHaveAttribute('data-testid', `take-${takeOf('clip-2', 2)}`);
  // Past the last take, L stays there.
  await page.keyboard.press('l');
  await expect(on).toHaveAttribute('data-testid', `take-${takeOf('clip-2', 2)}`);
  await page.keyboard.press('h');
  await expect(on).toHaveAttribute('data-testid', `take-${takeOf('clip-2', 1)}`);
});

test('a tap on a take puts it on stage, and its details open only on request', async ({
  page,
  studio,
  isMobile,
}) => {
  await open(page, studio);
  await stage(page, /^Production/);
  const take = page.getByTestId(`take-${takeOf('clip-2', 2)}`);
  if (isMobile) await take.locator('.tile').tap();
  else await take.locator('.tile').click();
  await expect(take).toHaveClass(/\bon\b/);
  const spot = page.getByTestId('spotlight');
  await expect(spot.locator('.spot-cap')).toContainText('clip-2take 2draft');
  if (isMobile) {
    // Nothing covers the stage: the details sheet stays closed.
    await expect(page.getByTestId('inspector')).toBeHidden();
    const frame = (await spot.locator('.spot-frame').boundingBox())!;
    const hit = await page.evaluate(
      `document.elementFromPoint(${frame.x + frame.width / 2}, ${frame.y + frame.height / 2})?.closest('[data-testid="spotlight"]') !== null`,
    );
    expect(hit, 'the stage is the top element at its centre').toBe(true);
    await page.getByRole('button', { name: 'Show or hide details' }).click();
  }
  await expect(page.getByTestId('selected-take')).toContainText('Slotclip-2');
});

test('a take shows one check line: a failed check, then the ones that did not run, then the passes', async ({
  page,
  studio,
}) => {
  await open(page, studio);
  await stage(page, /^Production/);
  const rejected = page.getByTestId(`take-${takeOf('clip-2', 1)}`);
  const summary = rejected.locator('.cks-sum');
  await expect(summary).toHaveAttribute('data-tone', 'risk');
  await expect(summary.locator('summary')).toHaveText(/^captions failed · 1 not run · \+\d+ pass$/);
  // Every verdict is one click away.
  await summary.locator('summary').click();
  await expect(summary.locator('.cks .chip', { hasText: 'captions · fail' })).toBeVisible();
  await expect(summary.locator('.cks .chip', { hasText: 'reviewer · not run' })).toBeVisible();
});

test('the feed names takes, versions and notes, not their ids', async ({ page, studio }) => {
  await open(page, studio);
  await page.keyboard.press('f');
  const feed = page.getByTestId('feed');
  await expect(feed).toContainText('clip-1 take 1 added');
  await expect(feed).toContainText('clip-2 v2 added');
  await expect(feed).toContainText('Answer to “Start on "nobody", not before it”');
  await expect(feed).not.toContainText(/\b(as|nt)_[0-9A-Z]{8}/);
  // A check verdict reads as words, never as the word the CLI writes.
  await expect(feed).toContainText('Check reviewer did not run on');
  await expect(feed).toContainText('Check captions failed on');
  await expect(feed).toContainText(/Check duration passed on clip-1 take 1/);
  await expect(feed).not.toContainText(/not_run|: (pass|fail)\b/);
});

/*
 * Every answer of the gate bar sits fully inside the screen at a phone width: on a touch phone,
 * and in a 390 px window with a keyboard, where the key caps make each button wider. The answers
 * wrap rather than scroll out of view: first at the recorded final gate, then at a choice gate
 * with long options and no line under the answers.
 */
for (const keyboard of [false, true]) {
  test(`every gate answer is fully in view at 390 px${keyboard ? ' with key caps' : ''}`, async ({
    page,
    studio,
    isMobile,
  }) => {
    test.skip(keyboard === isMobile, 'touch phones run the touch case, desktops the key caps');
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, studio);
    const answers = page.getByTestId('gate-banner').locator('.acts > .btn');
    const expectAllInView = async () => {
      const boxes = await answers.evaluateAll((buttons) =>
        buttons.map((button) => {
          const box = button.getBoundingClientRect();
          return { left: box.left, right: box.right, label: button.scrollWidth };
        }),
      );
      for (const box of boxes) {
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(390);
        // The label is not cut inside the button either.
        expect(box.label).toBeLessThanOrEqual(Math.ceil(box.right - box.left));
      }
    };
    await expect(answers).toHaveText([/^Accept missing checks/, /^Approve/, /^Notes/, 'Reject']);
    if (keyboard) await expect(answers.first().locator('.kbd')).toBeVisible();
    await expectAllInView();

    studio.mycs('gate', 'resolve', 'final', 'accept-not-run', '--by', 'user');
    studio.mycs(
      ...['gate', 'open', 'final', '--title', 'Which clips ship?'],
      ...['--options', 'ship-all-three-clips,ship-clip-1-only'],
    );
    await expect(answers).toHaveText([
      /^Ship-all-three-clips/,
      'Ship-clip-1-only',
      /^Notes/,
      'Reject',
    ]);
    await expect(page.getByTestId('gate-advice')).toHaveCount(0);
    await expectAllInView();
  });
}

/*
 * On a desktop the question of the gate bar takes the width the answers leave, and a question
 * longer than that wraps to a second line before it is cut. A question longer than two lines is
 * cut at the end of the second line.
 */
test('the gate question takes the free width of the bar and wraps to two lines before it is cut', async ({
  page,
  studio,
  isMobile,
}, testInfo) => {
  test.skip(isMobile, 'a phone bar always wraps the question');
  await open(page, studio);
  const banner = page.getByTestId('gate-banner');
  const question = banner.locator('.q strong');
  const measure = () =>
    question.evaluate((node) => {
      const box = node.getBoundingClientRect();
      const style = (
        globalThis as unknown as { getComputedStyle: (node: unknown) => { lineHeight: string } }
      ).getComputedStyle(node);
      const line = Number.parseFloat(style.lineHeight);
      return {
        lines: Math.round(box.height / line),
        cut: node.scrollHeight > node.clientHeight + 1 || node.scrollWidth > node.clientWidth + 1,
        right: box.right,
        answers: node.closest('.banner')!.querySelector('.acts')!.getBoundingClientRect().left,
      };
    });
  // A reject leaves the check that did not run unaccepted, so the advice line stays.
  const reopen = (title: string) => {
    studio.mycs('gate', 'resolve', 'final', 'reject', '--by', 'user');
    studio.mycs('gate', 'open', 'final', '--title', title, '--detail', 'clip-1 v1\nclip-2 v2');
  };

  const fits = 'Deliver 2 clips to reels and shorts, both with burned-in captions?';
  reopen(fits);
  await expect(question).toHaveText(fits);
  // The advice line under the answers takes no width from the question.
  await expect(banner.getByTestId('gate-advice')).toBeVisible();
  let size = await measure();
  expect(size.cut, 'question cut').toBe(false);
  expect(size.lines).toBe(1);
  expect(size.right).toBeLessThanOrEqual(size.answers);
  await shot(page, testInfo, 'gate-question-one-line');

  const wraps = `${fits} The second clip opens on the bucket challenge, and the first on the four square meters line, as the plan says.`;
  reopen(wraps);
  await expect(question).toHaveText(wraps);
  size = await measure();
  expect(size.cut, 'question cut').toBe(false);
  expect(size.lines).toBe(2);
  await shot(page, testInfo, 'gate-question-two-lines');

  const long = `${wraps} ${wraps} ${wraps}`;
  reopen(long);
  // Measure the reopened question, not the bar while it changes to it.
  await expect(question).toHaveText(long);
  size = await measure();
  expect(size.lines).toBe(2);
  expect(size.cut, 'question cut after two lines').toBe(true);
});

test('key caps and key hints show with a keyboard and hide on a touch phone', async ({
  page,
  studio,
  isMobile,
}) => {
  await open(page, studio);
  // The phone project is a touch context (hasTouch, isMobile); the desktop one has a mouse.
  const touch = await page.evaluate(
    () =>
      (globalThis as unknown as { matchMedia: (query: string) => { matches: boolean } }).matchMedia(
        '(hover: none) and (pointer: coarse)',
      ).matches,
  );
  expect(touch).toBe(isMobile);
  const dock = page.getByTestId('gate-banner');
  const hints = page.locator('.kbd, .keyhint');
  await expect(dock.locator('.kbd').first()).toBeAttached();
  await expect(page.locator('.keyhint').first()).toBeAttached();
  if (isMobile) {
    for (const hint of await hints.all()) await expect(hint).toBeHidden();
  } else {
    await expect(
      dock.getByRole('button', { name: /^Accept missing checks/ }).locator('.kbd'),
    ).toBeVisible();
    await expect(page.locator('.keyhint').first()).toBeVisible();
  }
  // The notes field names Ctrl+Enter only where a keyboard is likely.
  await dock.getByRole('button', { name: /^Notes/ }).click();
  await expect(dock.getByLabel('Notes for the agent')).toHaveAttribute(
    'placeholder',
    isMobile ? 'What should change?' : 'What should change? Ctrl+Enter sends.',
  );
});

test('the dock folds the gate details under one line, and opens them over the page', async ({
  page,
  studio,
  isMobile,
}) => {
  await open(page, studio);
  const dock = page.getByTestId('gate-banner');
  const details = dock.locator('details.gmore');
  const lines = [
    'clip-1 v1, delivered to reels',
    'clip-2 v2, both notes addressed',
    /^No reviewer for clip-2/,
  ];
  if (isMobile) {
    // A phone keeps the dock to the question and one line of answers; the details show in the
    // centre.
    await expect(details).toBeHidden();
    const answers = dock.locator('.acts > .btn');
    await expect(answers).toHaveText([/^Accept missing checks/, 'Approve', /^Notes/, 'Reject']);
    const tops = await answers.evaluateAll((buttons) =>
      buttons.map((button) => Math.round(button.getBoundingClientRect().top)),
    );
    expect(new Set(tops).size).toBe(1);
    const row = (await dock.locator('.acts').boundingBox())!;
    const last = (await answers.last().boundingBox())!;
    expect(last.x + last.width).toBeLessThanOrEqual(row.x + row.width);
    await page.keyboard.press('d');
    await expect(
      page
        .getByTestId('centre')
        .getByTestId('gate-decision')
        .getByTestId('gate-detail')
        .locator('li'),
    ).toHaveText(lines);
    return;
  }
  // Measure once the dock's animations and those inside it (the list's fade in) have ended, so a
  // frame mid-way does not count.
  const settled = () =>
    dock.evaluate((element) =>
      Promise.all(
        (
          element as unknown as {
            getAnimations(options: { subtree: boolean }): { finished: Promise<unknown> }[];
          }
        )
          .getAnimations({ subtree: true })
          .map((animation) => animation.finished),
      ),
    );
  await settled();
  const centre = page.getByTestId('centre');
  const before = (await dock.boundingBox())!;
  const centreTop = (await centre.boundingBox())!.y;
  const summary = details.locator('summary');
  await expect(summary).toHaveText('3 details');
  const list = details.getByTestId('gate-detail');
  await expect(list).toBeHidden();
  await summary.click();
  await expect(list.locator('li')).toHaveText(lines);
  await settled();
  // The list opens over the page: the dock keeps its height, and nothing under it moves.
  expect((await dock.boundingBox())!.height).toBeCloseTo(before.height, 0);
  expect((await centre.boundingBox())!.y).toBeCloseTo(centreTop, 0);
  expect((await list.boundingBox())!.y).toBeGreaterThanOrEqual(before.y + before.height - 1);
  await summary.click();
  await expect(list).toBeHidden();
});

test('the theme picker is there while the page loads, when it fails, and before the first run', async ({
  context,
  page,
  studio,
}, testInfo) => {
  const picker = (on: Page) => on.getByRole('combobox', { name: 'Theme' });
  // A page of its own for the load that hangs and the load that fails, as the browser logs the
  // failed request.
  const failing = await context.newPage();
  await failing.route('**/api/bootstrap', () => {});
  await failing.goto(studio.url);
  await expect(failing.getByRole('status')).toContainText('Loading the project');
  await expect(picker(failing)).toBeVisible();
  // No project name yet: the top bar and the title of the library name the app.
  await expect(failing.getByRole('banner')).toContainText('my-creative-studio');
  await failing.goto(new URL('#/library', studio.url).href);
  await expect(failing).toHaveTitle('Library · my-creative-studio');
  await failing.unroute('**/api/bootstrap');
  await failing.route('**/api/bootstrap', (route) =>
    route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({
        error: 'The project log could not be read.',
        hint: 'Run mycs doctor in the project.',
      }),
    }),
  );
  await failing.goto(studio.url);
  await expect(failing.getByRole('alert')).toContainText('Could not load the project');
  await picker(failing).selectOption('light');
  await expect.poll(() => failing.evaluate('document.documentElement.dataset.theme')).toBe('light');
  await failing.close();

  // A project with no run yet.
  const root = mkdtempSync(join(tmpdir(), 'mycs-e2e-empty-'));
  const project = join(root, 'project');
  const home = join(root, 'home');
  mkdirSync(join(project, '.my-creative-studio'), { recursive: true });
  mkdirSync(home);
  writeFileSync(join(project, '.my-creative-studio', 'events.jsonl'), '');
  const server = await serve(project, home);
  try {
    await page.goto(server.url);
    await expect(page.getByTestId('no-runs')).toBeVisible();
    await expect(picker(page)).toBeVisible();
    await shot(page, testInfo, 'no-runs');
  } finally {
    // The page leaves first: the browser logs an error for an event stream that is cut off.
    await page.goto('about:blank');
    await server.stop();
    rmSync(root, { recursive: true, force: true });
  }
});

test('while the studio server does not answer, the dock sends nothing', async ({
  context,
  studio,
}) => {
  // A page of its own: once the server stops, the browser logs the failed reconnects.
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await open(page, studio);
  const dock = page.getByTestId('gate-banner');
  await expect(dock.getByRole('button', { name: /^Approve/ })).toBeEnabled();
  await studio.stop();
  await expect(page.getByTestId('server-gone')).toBeVisible();
  await expect(dock).toContainText('The studio server is not answering');
  for (const button of await dock.getByRole('button').all()) await expect(button).toBeDisabled();
  // The keys do not answer either: A has no button to focus, N opens no notes field.
  await page.keyboard.press('n');
  await expect(dock.getByLabel('Notes for the agent')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('Answer the gate');
  await expect(page.getByRole('dialog')).toContainText('The studio server is not answering');
  expect(errors).toEqual([]);
  await page.close();
});

test('the delivery table lists each deliverable and what blocks it in plain words', async ({
  page,
  studio,
}, testInfo) => {
  await open(page, studio);
  await stage(page, /^Delivery/);
  const delivery = page.getByTestId('delivery');
  await expect(delivery.locator('.bh').first()).toHaveText('Delivery blocked');
  const rows = delivery.getByTestId('versions').locator('tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('clip-1 v1');
  await expect(rows.nth(0).locator('td').nth(2)).toHaveText('none');
  await expect(rows.nth(1)).toContainText('clip-2 v2');
  await expect(rows.nth(1).locator('td').nth(2)).toHaveText('reviewer');
  // The file delivered to the platform, with its spec checks.
  const files = delivery.getByTestId('delivered').locator('tbody tr');
  await expect(files).toHaveCount(1);
  await expect(files.nth(0).locator('td').nth(0)).toContainText('clip-1 for reels');
  await expect(files.nth(0).locator('.path')).toHaveText('deliver/reels/clip-1.mp4');
  for (const check of ['size', 'duration', 'fps', 'video', 'audio', 'loudness', 'true_peak']) {
    await expect(files.nth(0).locator('td').nth(1)).toContainText(`${check} · pass`);
  }
  await expect(files.nth(0).locator('td').nth(2)).toHaveText('none');
  await expect(page.getByTestId('blockers')).toHaveText(
    'Blocks delivery: reviewer on clip-2 v2 (not run). A failed check needs a fix and a new ' +
      'run; a check that did not run can be accepted at the final gate.',
  );
  // On a phone the delivered files sit below the fold.
  await delivery.getByTestId('delivered').scrollIntoViewIfNeeded();
  await shot(page, testInfo, 'delivery');
});

test('a gate answered on the page is written to the log by the user', async ({ page, studio }) => {
  await open(page, studio);
  await page
    .getByTestId('gate-banner')
    .getByRole('button', { name: /^Accept missing checks/ })
    .click();
  await expect(page.getByTestId('gate-banner')).toHaveCount(0);
  const last = studio.events().at(-1);
  expect(last).toMatchObject({
    by: 'user',
    type: 'gate.resolve',
    data: { gate: 'final', answer: 'accept-not-run', via: 'page' },
  });
  // The feed says where each answer was given: this one on the page, a relayed one from the CLI.
  studio.mycs('gate', 'open', 'final', '--title', 'Ship the last cut?');
  studio.mycs('gate', 'resolve', 'final', 'approve', '--by', 'user');
  expect(studio.events().at(-1)).toMatchObject({ by: 'user', data: { via: 'cli' } });
  await page.keyboard.press('f');
  const feed = page.getByTestId('feed');
  await expect(feed).toContainText(
    'final: accept-not-run (Ship the clips?) · answered on the page',
  );
  await expect(feed).toContainText('final: approve (Ship the last cut?) · answered from the CLI');
  await page.keyboard.press('f');
  // The stage the answer signed off says it too.
  await expect(
    page.getByTestId('stages').getByRole('button', { name: /^Review rounds/ }),
  ).toHaveAttribute(
    'title',
    /^W5 Review rounds: signed off \d\d:\d\d by you, answered from the CLI$/,
  );
  // The accepted check no longer blocks, and v2 passed the caption check that failed on v1.
  await stage(page, /^Delivery/);
  await expect(page.getByTestId('delivery').locator('.bh').first()).toHaveText(
    'Delivery nothing blocks delivery',
  );
  await expect(page.getByTestId('blockers')).toHaveCount(0);
});

test('pause and resume from the feed drawer are written by the user', async ({ page, studio }) => {
  await open(page, studio);
  const feed = page.getByTestId('feed');
  await feed.getByRole('button', { name: 'Pause' }).click();
  await expect(feed.getByRole('button', { name: 'Resume' })).toBeVisible();
  expect(studio.events().at(-1)).toMatchObject({ by: 'user', type: 'run.pause' });
  await feed.getByRole('button', { name: 'Resume' }).click();
  await expect(feed.getByRole('button', { name: 'Pause' })).toBeVisible();
  expect(studio.events().at(-1)).toMatchObject({ by: 'user', type: 'run.resume' });
});

test('an event the agent writes while the page is open shows without a reload', async ({
  page,
  studio,
}) => {
  await open(page, studio);
  // A mark on the window: a reload would drop it.
  await page.evaluate('window.loaded = "first load"');
  studio.mycs('say', 'Recutting clip-2 with shorter captions.');
  await expect(page.getByTestId('latest')).toContainText('Recutting clip-2 with shorter captions.');
  expect(await page.evaluate('window.loaded')).toBe('first load');
});

test('replay shows the run at a past event, and Esc goes back to live', async ({
  page,
  studio,
}) => {
  await open(page, studio);
  const total = recordedEvents.length;
  await page.keyboard.press('k');
  await expect(page.getByTestId('replay')).toContainText(`Replay · event ${total - 1} of ${total}`);
  // The final gate is the last event, so one event back it was not asked yet.
  await expect(page.getByTestId('gate-banner')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('replay')).toHaveCount(0);

  // The scrubber goes to the moment the plan was asked: the storyboard gate waits on the user.
  const asked =
    recordedEvents.findIndex(
      (event) => event.type === 'gate.open' && event.data.gate === 'storyboard',
    ) + 1;
  await page.getByRole('slider', { name: 'Replay the run at a past event' }).fill(String(asked));
  await expect(page.getByTestId('replay')).toContainText(`Replay · event ${asked} of ${total}`);
  await expect(page.getByTestId('gate-banner')).toContainText('Approve the clips plan?');
  await expect(page.getByTestId('centre').locator('h3')).toHaveText('Pre-production');
  await page
    .getByTestId('replay')
    .getByRole('button', { name: /Back to live/ })
    .click();
  await expect(page.getByTestId('replay')).toHaveCount(0);
});

test('the since bar counts the events since the last visit, and E marks them read', async ({
  page,
  studio,
  isMobile,
}) => {
  test.skip(isMobile, 'The phone layout has no since bar by design.');
  const bootstrap = (await (await page.request.get(`${studio.url}/api/bootstrap`)).json()) as {
    project: { dir: string };
  };
  const seen = recordedEvents.at(-4)!.id;
  const key = `mycs:seen:${bootstrap.project.dir}:r1`;
  await page.addInitScript({
    content: `localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(seen)});`,
  });
  await open(page, studio);
  await expect(page.getByTestId('since')).toContainText('3 events since you last looked');
  await page.keyboard.press('e');
  await expect(page.getByTestId('since')).toHaveCount(0);
});

test('the gate bar and a mode switch fade in briefly, and not at all with reduced motion', async ({
  page,
  studio,
}) => {
  // Browser code goes in as text, because the repo type-checks without the DOM library.
  const motion = (selector: string) =>
    page.evaluate(`(() => {
      const style = getComputedStyle(document.querySelector(${JSON.stringify(selector)}));
      return { name: style.animationName, seconds: parseFloat(style.animationDuration) };
    })()`) as Promise<{ name: string; seconds: number }>;
  await open(page, studio);
  const banner = await motion('[data-testid="gate-banner"]');
  // The dock arrives as a layout move (250–500 ms) into a place kept for it.
  expect(banner.name).toBe('drop-in');
  expect(banner.seconds).toBeGreaterThanOrEqual(0.25);
  expect(banner.seconds).toBeLessThanOrEqual(0.5);
  await page.keyboard.press('d');
  await expect(page.getByTestId('centre').locator('h3')).toHaveText('Review rounds');
  expect(await motion('[data-testid="centre"] > *')).toMatchObject({ name: 'rise-in' });

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.keyboard.press('m');
  expect((await motion('[data-testid="gate-banner"]')).name).toBe('none');
  expect((await motion('[data-testid="centre"] > *')).name).toBe('none');
});

test('the page opens dark, and the palette switches it to light, which stays after a reload', async ({
  page,
  studio,
  isMobile,
}) => {
  // Browser code goes in as text, because the repo type-checks without the DOM library.
  const theme = () => page.evaluate('document.documentElement.dataset.theme');
  const background = () => page.evaluate('getComputedStyle(document.body).backgroundColor');
  await open(page, studio);
  expect(await theme()).toBe('dark');
  expect(await background()).toBe('rgb(12, 13, 19)');

  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.getByRole('dialog')).toContainText('Theme: system');
  await page.keyboard.type('Theme: light');
  await page.keyboard.press('Enter');
  await expect.poll(theme).toBe('light');
  expect(await background()).toBe('rgb(233, 235, 241)');

  await page.reload();
  await expect(page.getByTestId('gate-banner')).toBeVisible();
  expect(await theme()).toBe('light');
  expect(await background()).toBe('rgb(233, 235, 241)');
  // The top bar picker shows the choice on a desktop; a phone has the palette commands only.
  const picker = page.getByRole('combobox', { name: 'Theme' });
  if (isMobile) await expect(picker).toBeHidden();
  else {
    await expect(picker).toHaveValue('light');
    await picker.selectOption('dark');
    await expect.poll(theme).toBe('dark');
  }
});

test('keyboard shortcuts switch the mode, open the feed and the palette', async ({
  page,
  studio,
}) => {
  await open(page, studio);
  const centre = page.getByTestId('centre');
  await page.keyboard.press('d');
  await expect(modeButton(page, 'Document')).toHaveAttribute('aria-pressed', 'true');
  await expect(centre.locator('h3')).toHaveText('Review rounds');
  // The waiting gate shows what it decides in document mode; media mode is the review room.
  await expect(centre.getByTestId('gate-decision')).toBeVisible();
  await page.keyboard.press('m');
  await expect(modeButton(page, 'Media')).toHaveAttribute('aria-pressed', 'true');
  await expect(centre.getByTestId('review-room')).toBeVisible();
  const feedToggle = page.getByTestId('feed').getByRole('button', { name: /^Feed/ });
  await page.keyboard.press('f');
  await expect(feedToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId('feed')).toContainText('clip-1 is delivered');
  await page.keyboard.press('f');
  await expect(feedToggle).toHaveAttribute('aria-expanded', 'false');

  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog');
  await expect(palette).toBeVisible();
  await expect(palette).toContainText('Pause after this step');
  await page.keyboard.type('Go to W0');
  await page.keyboard.press('Enter');
  await expect(palette).toHaveCount(0);
  await expect(centre.locator('h3')).toHaveText('Brief');

  // A focuses the suggested answer: here accepting the check that did not run.
  await page.keyboard.press('a');
  await expect(
    page.getByTestId('gate-banner').getByRole('button', { name: /^Accept missing checks/ }),
  ).toBeFocused();
});
