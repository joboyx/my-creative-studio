import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Locator, test as base } from '@playwright/test';
import { expect, freshHome, openHood, serve, watchProblems } from './studio.js';

/*
 * Image assets in media mode: a crop set and a carousel made with the built CLI, as an agent
 * makes them (image.crop with a cutout as the subject, design.render one slide per run), served
 * by mycs serve. Each tile has the shape of its picture, and the slides stand in slide order
 * though they were made out of order. The images are made with ffmpeg; no media is committed.
 */

const repo = fileURLToPath(new URL('..', import.meta.url));

/**
 * A served run with a crop set (slots post, story, thumbnail) and three carousel slides.
 */
interface ImageRun {
  url: string;
}

/**
 * A carousel of three slides: a title on each, and the counter in the overlay.
 */
function carousel(photo: string): unknown {
  const slide = (title: string) => ({
    layers: [
      {
        type: 'text',
        name: 'title',
        text: title,
        box: { x: 80, y: 900, width: 920, height: 300 },
        size: 110,
        min_size: 60,
      },
    ],
  });
  return {
    size: 'instagram.carousel',
    background: '#0b1020',
    layers: [
      {
        type: 'image',
        image: photo,
        box: { x: 0, y: 0, width: 1080, height: 800 },
        opacity: 0.6,
      },
    ],
    overlay: [
      {
        type: 'text',
        name: 'counter',
        text: '{slide}/{slides}',
        box: { x: 860, y: 80, width: 140, height: 50 },
        size: 32,
        align: 'right',
      },
    ],
    slides: [slide('The hook'), slide('The point'), slide('Save this')],
  };
}

const test = base.extend<{ images: ImageRun; problems: string[] }>({
  // eslint-disable-next-line no-empty-pattern
  images: async ({}, use) => {
    const root = mkdtempSync(join(tmpdir(), 'mycs-e2e-image-'));
    const home = join(root, 'home');
    const project = join(root, 'project');
    freshHome(home);
    mkdirSync(join(project, 'sources'), { recursive: true });
    mkdirSync(join(project, 'work'));
    const env = { ...process.env, MY_CREATIVE_STUDIO_HOME: home };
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
    const ffmpeg = (name: string, source: string, filter: string) =>
      execFileSync('ffmpeg', [
        ...['-v', 'error', '-f', 'lavfi', '-i', source, '-vf', filter],
        ...['-frames:v', '1', '-update', '1', join(project, 'sources', name)],
      ]);
    // A 2400x1600 photo stand-in, and a cutout of it: one opaque box, the subject.
    ffmpeg('photo.png', 'testsrc2=size=2400x1600', 'null');
    ffmpeg(
      'subject.png',
      'color=c=white:s=2400x1600',
      "format=rgba,geq=r=255:g=255:b=255:a='255*between(X,1000,1399)*between(Y,300,1099)'",
    );

    mycs('setup', '--yes', '--json');
    mycs('init');
    mycs(
      'run',
      'start',
      '--title',
      'Launch post',
      '--size',
      'standard',
      '--budget',
      '5',
      '--by',
      'user',
    );
    mycs('stage', 'W3');
    const add = (path: string) =>
      String(
        mycs('asset', 'add', path, '--licence', 'own', '--source', 'made for the test')['asset_id'],
      );
    const photo = add('sources/photo.png');
    const subject = add('sources/subject.png');
    for (const [size, slot] of [
      ['instagram.post', 'post'],
      ['instagram.story', 'story'],
      ['youtube.thumbnail', 'thumbnail'],
    ] as const) {
      mycs(
        'run',
        'image.crop',
        '--source',
        photo,
        '--subject',
        subject,
        '--size',
        size,
        '--slot',
        slot,
      );
    }
    writeFileSync(join(project, 'work', 'carousel.json'), JSON.stringify(carousel(photo)));
    // Made out of order: the board still shows slide-1, slide-2, slide-3.
    for (const n of ['3', '1', '2']) {
      mycs(
        'run',
        'design.render',
        '--spec',
        'work/carousel.json',
        '--slide',
        n,
        '--slot',
        `slide-${n}`,
      );
    }
    const server = await serve(project, home);
    await use({ url: server.url });
    await server.stop();
    rmSync(root, { recursive: true, force: true });
  },
  problems: async ({ page }, use) => {
    const problems = await watchProblems(page);
    await use(problems);
    expect(problems, 'page errors, console errors and CSP violations').toEqual([]);
  },
});

/**
 * The height over the width of a tile as drawn.
 */
async function shape(tile: Locator): Promise<number> {
  const box = await tile.boundingBox();
  expect(box).not.toBeNull();
  return box!.height / box!.width;
}

test('a crop set and a carousel show as image tiles of their own shape, slides in order', async ({
  page,
  images,
  problems,
}, testInfo) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await openHood(page, images.url);
  await page
    .getByRole('group', { name: 'Centre mode' })
    .getByRole('button', { name: 'Media' })
    .click();

  const board = page.locator('.board');
  const columns = board.locator('section.col');
  await expect(columns).toHaveCount(6);
  const slots = await columns.evaluateAll((elements) =>
    elements.map((element) => (element as unknown as { ariaLabel: string }).ariaLabel),
  );
  expect(slots).toEqual([
    'Slot post',
    'Slot story',
    'Slot thumbnail',
    'Slot slide-1',
    'Slot slide-2',
    'Slot slide-3',
  ]);
  await expect(board.locator('section.col > .lbl .sz')).toHaveText([
    '1080×1350',
    '1080×1920',
    '1280×720',
    '1080×1350',
    '1080×1350',
    '1080×1350',
  ]);

  // Every image loads from /media/ and draws whole (contain) on the checkerboard.
  const pictures = board.locator('.tile.img img');
  await expect(pictures).toHaveCount(6);
  for (const picture of await pictures.all()) {
    await expect
      .poll(() =>
        picture.evaluate(
          (element) => (element as unknown as { naturalWidth: number }).naturalWidth,
        ),
      )
      .toBeGreaterThan(0);
  }

  const tile = (slot: string) =>
    page.getByRole('region', { name: `Slot ${slot}` }).locator('.tile');
  expect(await shape(tile('story'))).toBeCloseTo(1920 / 1080, 1);
  expect(await shape(tile('slide-1'))).toBeCloseTo(1350 / 1080, 1);
  expect(await shape(tile('thumbnail'))).toBeCloseTo(720 / 1280, 1);
  // The landscape thumbnail takes two board tracks, so it is not drawn at half the height.
  await expect(page.getByRole('region', { name: 'Slot thumbnail' })).toHaveClass(/\bwide\b/);
  const thumbnail = await tile('thumbnail').boundingBox();
  const slide = await tile('slide-1').boundingBox();
  expect(thumbnail!.width).toBeGreaterThan(slide!.width * 1.8);
  // No tile is wider than its column: a large picture does not push into the next column.
  for (const column of await columns.all()) {
    const outer = await column.boundingBox();
    const inner = await column.locator('.tile').boundingBox();
    expect(inner!.x + inner!.width).toBeLessThanOrEqual(outer!.x + outer!.width + 0.5);
  }

  const path = testInfo.outputPath(`image-board-${testInfo.project.name}.png`);
  await page.screenshot({ path, animations: 'disabled' });
  await testInfo.attach('image board', { path, contentType: 'image/png' });
  expect(problems).toEqual([]);
});

/*
 * The takes of the filmstrip that lie past its right edge, as the page draws them. Browser code
 * goes in as text, because the repo type-checks without the DOM library.
 */
const TAKES_PAST_RIGHT = `(() => {
  const edge = document.querySelector('.board').getBoundingClientRect().right;
  return [...document.querySelectorAll('.board .tk')].filter(
    (take) => take.getBoundingClientRect().right > edge + 1,
  ).length;
})()`;

test('the filmstrip counts the takes past its edge, beside the strip, and L brings the take on stage into view', async ({
  page,
  images,
}) => {
  await openHood(page, images.url);
  await page
    .getByRole('group', { name: 'Centre mode' })
    .getByRole('button', { name: 'Media' })
    .click();
  const board = page.getByRole('group', { name: 'Filmstrip' });
  const takes = board.locator('.tk');
  await expect(takes).toHaveCount(6);

  // The button says how many takes lie past the edge, and sits beside the strip, not on a take.
  const on = page.getByRole('button', { name: /^Scroll the filmstrip on: \d+ more takes?$/ });
  await expect(on).toBeVisible();
  const hidden = Number(/(\d+) more/.exec((await on.getAttribute('aria-label')) ?? '')?.[1]);
  expect(hidden).toBeGreaterThan(0);
  expect(hidden).toBe(await page.evaluate<number>(TAKES_PAST_RIGHT));
  await expect(on).toContainText(String(hidden));
  const strip = (await board.boundingBox())!;
  const button = (await on.boundingBox())!;
  expect(button.x).toBeGreaterThanOrEqual(strip.x + strip.width);
  // Level with the takes: its middle lies inside the first card's height.
  const card = (await takes.first().boundingBox())!;
  expect(button.y + button.height / 2).toBeGreaterThan(card.y);
  expect(button.y + button.height / 2).toBeLessThan(card.y + card.height);

  // L steps the stage through the takes; the one on stage always scrolls into the strip.
  for (let step = 1; step < 6; step += 1) {
    await page.keyboard.press('l');
    const staged = board.locator('.tk.on');
    await expect(staged).toHaveCount(1);
    await expect
      .poll(async () => {
        const box = (await staged.boundingBox())!;
        const now = (await board.boundingBox())!;
        return box.x >= now.x - 1 && box.x + box.width <= now.x + now.width + 1;
      })
      .toBe(true);
  }
  // At the last take nothing lies past the right edge; the back button counts the rest.
  await expect(on).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: /^Scroll the filmstrip back: \d+ more takes?$/ }),
  ).toBeVisible();
});

test('a board with no video offers no safe zones, and its settings read as labelled rows', async ({
  page,
  images,
  isMobile,
}) => {
  await openHood(page, images.url);
  await page
    .getByRole('group', { name: 'Centre mode' })
    .getByRole('button', { name: 'Media' })
    .click();
  await expect(page.getByRole('group', { name: 'Filmstrip' }).locator('.tk')).toHaveCount(6);
  await expect(page.getByRole('button', { name: /^Safe zones/ })).toHaveCount(0);
  // The palette lists the command with the reason it cannot run here.
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('safe zones');
  await expect(page.getByRole('dialog')).toContainText(
    'Safe zones frame a video take; this view has none',
  );
  await page.keyboard.press('Escape');

  // The thumbnail crop: its size setting is a labelled row, not JSON.
  await page
    .getByRole('region', { name: 'Slot thumbnail' })
    .locator('.tk')
    .getByRole('button')
    .first()
    .click();
  if (isMobile) await page.getByRole('button', { name: 'Show or hide details' }).click();
  const take = page.getByTestId('selected-take');
  await expect(take).toBeVisible();
  const value = (term: string) => take.locator(`dt:text-is("${term}") + dd`);
  await expect(value('Size')).toHaveText('youtube.thumbnail');
  // The crop window, an object, folds into one row per key.
  for (const key of ['x', 'y', 'width', 'height']) {
    await expect(value(`Window · ${key}`)).toHaveText(/^\d+$/);
  }
  const values = await take.locator('dd').allTextContents();
  expect(values.join('\n')).not.toMatch(/[{}]/);
  const terms = await take.locator('dt').allTextContents();
  expect(terms.join('\n')).not.toMatch(/[_{]/);
});
