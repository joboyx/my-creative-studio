import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { expect, openHood, test } from './studio.js';

/*
 * Performance budgets of the studio page, on the recorded clips run. The size budgets are the
 * measured value at the time they were set plus about 20% headroom; each test prints what it
 * measured. The first paint (1 s) and the event-to-page (300 ms) budgets are fixed targets.
 */

/**
 * The run page shows its content (the first block of the stage document is in the page) this
 * soon after navigation, in ms, on a desktop from a warm server and a cold browser cache.
 */
const FIRST_PAINT_MS = 1000;

/**
 * An event appended to the log shows on the open page this soon after its `at` time, in ms: the
 * server follows the log, streams the event and the page draws it.
 */
const EVENT_TO_PAGE_MS = 300;

/**
 * The size of `/api/bootstrap` for the recorded run, in bytes.
 */
const BOOTSTRAP_BYTES = 24_000;

/**
 * The page scripts but the 3D view, gzipped, in bytes.
 */
const SCRIPTS_GZIP_BYTES = 245_000;

/**
 * The 3D view (`<model-viewer>` with three.js), gzipped, in bytes. It loads only when a 3D model
 * is on screen, so it has its own budget and the page's stays as it was.
 */
const MODEL_VIEW_GZIP_BYTES = 345_000;

/**
 * The file name start of the 3D view's chunk (`viewer/src/review/ModelView.tsx`).
 */
const MODEL_VIEW_CHUNK = 'ModelView-';

const assets = fileURLToPath(new URL('../dist/viewer/assets/', import.meta.url));

/*
 * The two pages of a run, each with its address, its first content, what shows once it is there,
 * and where a new line of the agent shows. The first content of Now is the grid of the clips.
 * The first content of the centre under the hood is a composed block, the delivery table, a
 * waiting gate with what it decides, or the review room's player.
 */
const PAGES = [
  {
    name: 'Now',
    path: '',
    content: '[data-testid="now"] [data-testid="now-grid"]',
    shown: 'now-grid',
    latest: 'now-news',
  },
  {
    name: 'the page under the hood',
    path: '/#/?view=review',
    content:
      '[data-testid="centre"] :is([data-testid^="block-"], [data-testid="delivery"], [data-testid="gate-decision"], [data-testid="review-player"])',
    shown: 'review-player',
    latest: 'latest',
  },
] as const;

for (const entry of PAGES) {
  test(`${entry.name} shows its content within the first paint budget`, async ({
    page,
    studio,
    isMobile,
  }, testInfo) => {
    test.skip(isMobile, 'The budget is set for a desktop.');
    // A warm server: it has answered the page, its scripts and the bootstrap once.
    const html = await (await page.request.get(studio.url)).text();
    for (const src of html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)) {
      await page.request.get(`${studio.url}${src[1]}`);
    }
    await page.request.get(`${studio.url}/api/bootstrap`);
    /*
     * The time from navigation to the first content. Browser code goes in as text, because the
     * repo type-checks without the DOM library.
     */
    await page.addInitScript({
      content: `new MutationObserver((_, observer) => {
        if (document.querySelector(${JSON.stringify(entry.content)}) === null) return;
        window.shownAt = performance.now();
        observer.disconnect();
      }).observe(document, { childList: true, subtree: true });`,
    });
    await page.goto(`${studio.url}${entry.path}`);
    await expect(page.getByTestId(entry.shown)).toBeVisible();
    const ms = (await page.evaluate('window.shownAt')) as number;
    const type = `first meaningful paint, ${entry.name}`;
    console.log(`${type}: ${ms.toFixed(0)} ms (budget ${FIRST_PAINT_MS} ms)`);
    testInfo.annotations.push({ type, description: `${ms.toFixed(0)} ms` });
    expect(ms).toBeLessThan(FIRST_PAINT_MS);
  });

  test(`an event the agent writes shows on ${entry.name} within the latency budget`, async ({
    page,
    studio,
  }, testInfo) => {
    await page.goto(`${studio.url}${entry.path}`);
    await expect(page.getByTestId('gate-banner')).toBeVisible();
    const text = 'Latency probe: recutting clip-2.';
    /*
     * The page notes the wall-clock time when it first shows the new text; the event carries the
     * time the CLI wrote it, on the same machine clock.
     */
    await page.evaluate(`new MutationObserver((_, observer) => {
      const latest = document.querySelector('[data-testid="${entry.latest}"]');
      if (latest === null || !latest.textContent.includes(${JSON.stringify(text)})) return;
      window.seenAt = Date.now();
      observer.disconnect();
    }).observe(document.body, { childList: true, subtree: true, characterData: true });`);
    studio.mycs('say', text);
    await expect(page.getByTestId(entry.latest)).toContainText(text);
    const event = studio.events().at(-1)!;
    expect(event).toMatchObject({ type: 'say', data: { text } });
    const ms = ((await page.evaluate('window.seenAt')) as number) - Date.parse(event.at);
    const type = `event to page, ${entry.name}`;
    console.log(`${type} (${testInfo.project.name}): ${ms} ms (budget ${EVENT_TO_PAGE_MS} ms)`);
    testInfo.annotations.push({ type, description: `${ms} ms` });
    expect(ms).toBeLessThan(EVENT_TO_PAGE_MS);
  });
}

test('the bootstrap payload of the recorded run stays within its budget', async ({
  page,
  studio,
  isMobile,
}, testInfo) => {
  test.skip(isMobile, 'The payload does not depend on the screen size.');
  const body = await (await page.request.get(`${studio.url}/api/bootstrap`)).body();
  console.log(`bootstrap payload: ${body.length} bytes (budget ${BOOTSTRAP_BYTES})`);
  testInfo.annotations.push({ type: 'bootstrap payload', description: `${body.length} bytes` });
  expect(body.length).toBeLessThan(BOOTSTRAP_BYTES);
});

test('the page scripts stay within the gzip budget', async ({ isMobile }, testInfo) => {
  test.skip(isMobile, 'The scripts do not depend on the screen size.');
  const scripts = readdirSync(assets).filter((name) => name.endsWith('.js'));
  const gzip = (names: string[]) =>
    names.reduce((sum, name) => sum + gzipSync(readFileSync(join(assets, name))).length, 0);
  const modelView = scripts.filter((name) => name.startsWith(MODEL_VIEW_CHUNK));
  expect(modelView).toHaveLength(1);
  const bytes = gzip(scripts.filter((name) => !name.startsWith(MODEL_VIEW_CHUNK)));
  const model = gzip(modelView);
  console.log(`page scripts: ${bytes} bytes gzip (budget ${SCRIPTS_GZIP_BYTES})`);
  console.log(`3D view: ${model} bytes gzip (budget ${MODEL_VIEW_GZIP_BYTES})`);
  testInfo.annotations.push({ type: 'scripts gzip', description: `${bytes} bytes` });
  testInfo.annotations.push({ type: '3D view gzip', description: `${model} bytes` });
  expect(bytes).toBeLessThan(SCRIPTS_GZIP_BYTES);
  expect(model).toBeLessThan(MODEL_VIEW_GZIP_BYTES);
});

test('the page loads the 3D view only when a 3D model is on screen', async ({ page, studio }) => {
  const loaded: string[] = [];
  page.on('request', (request) => loaded.push(new URL(request.url()).pathname));
  await openHood(page, studio.url);
  await expect(page.getByTestId('review-player')).toBeVisible();
  expect(loaded.filter((path) => path.includes(MODEL_VIEW_CHUNK))).toEqual([]);
});
