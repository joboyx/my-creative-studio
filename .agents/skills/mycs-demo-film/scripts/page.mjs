#!/usr/bin/env node
/* global document -- the functions given to page.evaluate run in the browser */
/*
 * Photographs the real studio page for the film.
 *
 *   node page.mjs --kit <folder> --out <folder>
 *
 * It copies the demo job of the kit, cuts the event log of the copy back to its start and serves
 * the copy with this repo's own `bin/mycs`. Then it gives the log back to the open page in steps
 * (the `marks` of film.json), so the page updates as it did while the job ran, and it saves each
 * part of the page as a picture at every step. Nothing on the page is drawn or edited; only the
 * moment that a video tile shows is chosen (`posters`), and in a tile that still shows a face
 * the head is blurred (`soften`).
 */
import { spawn, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  constants,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';

const HERE = dirname(realpathSync(fileURLToPath(import.meta.url)));
const REPO = resolve(HERE, '../../../..');
const { values } = parseArgs({ options: { kit: { type: 'string' }, out: { type: 'string' } } });
if (values.kit === undefined || values.out === undefined) {
  process.stderr.write('usage: node page.mjs --kit <folder> --out <folder>\n');
  process.exit(2);
}
const film = JSON.parse(readFileSync(join(HERE, '../film.json'), 'utf8'));
const out = resolve(values.out);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const work = mkdtempSync(join(tmpdir(), 'mycs-demo-film-'));
// A run that fails before its end must not leave the copy of the job behind.
process.on('exit', () => rmSync(work, { recursive: true, force: true }));
const project = join(work, basename(film.job));
cpSync(join(values.kit, film.job), project, { recursive: true, mode: constants.COPYFILE_FICLONE });
const logFile = join(project, '.my-creative-studio/events.jsonl');
const lines = readFileSync(logFile, 'utf8').split('\n').filter(Boolean);
rmSync(join(project, '.my-creative-studio/cache'), { recursive: true, force: true });

let from = 0;
const marks = film.marks.map(({ name, match }) => {
  const at = lines.findIndex((line, index) => index >= from && new RegExp(match).test(line));
  if (at === -1) throw new Error(`film.json: no event of the job matches the mark "${name}"`);
  from = at;
  return {
    name,
    end: at + 1,
    at: JSON.parse(lines[at]).at,
  };
});
writeFileSync(logFile, `${lines.slice(0, marks[0].end).join('\n')}\n`);

const home = join(work, 'home');
const env = { ...process.env, MY_CREATIVE_STUDIO_HOME: home };
const mycs = join(REPO, 'bin/mycs');
const setup = spawnSync(mycs, ['setup', '--yes'], { env, encoding: 'utf8' });
if (setup.status !== 0) throw new Error(`mycs setup failed: ${setup.stderr}`);
const errors = [];
let server;
let browser;
let url;

/**
 * Serves the copy of the job, and returns the address of its page.
 */
function serve() {
  server = spawn(mycs, ['serve', '--host', '127.0.0.1'], { cwd: project, env });
  return new Promise((done, fail) => {
    let text = '';
    server.stdout.on('data', (chunk) => {
      text += chunk;
      if (text.includes('\n')) done(JSON.parse(text).url);
    });
    server.on('exit', (code) => fail(new Error(`mycs serve ended with ${code}`)));
  });
}

/**
 * Opens the page at one size, with the clock of the job.
 */
async function open(viewport, deviceScaleFactor) {
  const page = await browser.newPage({ viewport, deviceScaleFactor, colorScheme: 'dark' });
  page.setDefaultTimeout(8000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.setFixedTime(new Date(marks[0].at));
  await page.goto(url);
  await page.getByTestId('now').waitFor();
  return page;
}

/**
 * Shows the chosen moment in every video tile, and waits until the pictures are there.
 */
async function pose(page, times) {
  await page.waitForTimeout(900);
  await page.evaluate(
    async ({ posters, part }) => {
      const once = (video, event) =>
        new Promise((done) => {
          video.addEventListener(event, done, { once: true });
          setTimeout(done, 1000);
        });
      // The page moves a tile to its own moment once the video loads, so seek until it stays.
      const seek = async (video, seconds) => {
        for (let turn = 0; turn < 20; turn += 1) {
          video.pause();
          if (video.readyState >= 1) {
            const target = Math.min(seconds, video.duration - 0.2); // a short new version ends before it
            const there = video.readyState >= 2 && Math.abs(video.currentTime - target) < 0.02;
            if (there && turn > 0) return;
            if (!there) {
              const seeked = once(video, 'seeked');
              video.currentTime = target;
              await seeked;
            }
          }
          await new Promise((done) => setTimeout(done, 200));
        }
        throw new Error(`a video did not stay at ${seconds} s`);
      };
      const jobs = [];
      for (const [part, seconds] of Object.entries(posters)) {
        const tiles = `[data-testid="now-part-${part}"] video, [data-testid="result-${part}"] video`;
        for (const video of document.querySelectorAll(tiles)) jobs.push(seek(video, seconds));
      }
      const open = document.querySelector('[data-testid="review-player"] video');
      if (open !== null) jobs.push(seek(open, posters[part]));
      await Promise.all(jobs);
    },
    { posters: times, part: film.note.part },
  );
  await page.waitForTimeout(250);
}

const tab = (page, name) => page.getByRole('button', { name });

const shots = [];
const shoot = async (locator, name) => {
  if ((await locator.count()) === 0) return;
  await locator.first().screenshot({ path: join(out, `${name}.png`), animations: 'disabled' });
  const { width, height } = await locator.first().boundingBox();
  shots.push({ name, width, height });
};

/**
 * Saves a clip tile with a little of the page around it, so its caption does not touch the edge.
 */
const shootTile = async (page, locator, name) => {
  if ((await locator.count()) === 0) return;
  const margin = 4; // the page leaves more than twice this between two tiles
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  const clip = {
    x: box.x - margin,
    y: box.y - margin,
    width: box.width + 2 * margin,
    height: box.height + 2 * margin,
  };
  await page.screenshot({ path: join(out, `${name}.png`), clip, animations: 'disabled' });
  shots.push({ name, width: clip.width, height: clip.height });
};

/**
 * Types the note on the Results page letter by letter, and saves the form after each letter.
 */
async function typeNote(page) {
  const { part, seconds, text } = film.note;
  await tab(page, /^Results/)
    .first()
    .click();
  await page.getByTestId(`result-${part}`).click();
  await pose(page, { ...film.posters, [part]: seconds });
  await page.waitForTimeout(400);
  await shoot(page.locator('.rv-player'), 'player');
  const form = page.getByTestId('note-form');
  await form.locator('textarea').click();
  await form.locator('textarea').evaluate((field) => (field.style.caretColor = 'transparent'));
  for (let letters = 0; letters <= text.length; letters += 1) {
    if (letters > 0) await page.keyboard.type(text[letters - 1]);
    await shoot(form, `form-${String(letters).padStart(2, '0')}`);
  }
  await form.locator('textarea').fill('');
  const send = await form.locator('button[type=submit]').boundingBox();
  const box = await form.boundingBox();
  shots.push({
    name: 'send-button',
    x: (send.x - box.x) / box.width,
    y: (send.y - box.y) / box.height,
    width: send.width / box.width,
    height: send.height / box.height,
  });
}

try {
  url = await serve();
  browser = await chromium.launch();
  const phone = await open({ width: 420, height: 1100 }, 4);
  const wide = await open({ width: 1600, height: 900 }, 1.5);
  for (const [index, mark] of marks.entries()) {
    if (index > 0) {
      appendFileSync(logFile, `${lines.slice(marks[index - 1].end, mark.end).join('\n')}\n`);
    }
    for (const page of [phone, wide]) await page.clock.setFixedTime(new Date(mark.at));
    await tab(phone, /^Now$/).first().click();
    await pose(phone, film.posters);
    const now = phone.getByTestId('now');
    await shoot(now.locator('h1, h2').first(), `${mark.name}-title`);
    await shoot(phone.getByTestId('now-work'), `${mark.name}-work`);
    for (const step of await phone.getByTestId('now-steps').locator('> li').all()) {
      const id = (await step.getAttribute('data-testid')).replace('now-step-', '');
      await shoot(step, `${mark.name}-step-${id}`);
    }
    for (const { tile, head } of film.soften) {
      if (!tile.startsWith(`${mark.name}-`)) continue;
      const card = phone.getByTestId(`now-part-${tile.slice(mark.name.length + 1)}`);
      await card.locator('img, video').evaluate((picture, [x, y, width, height]) => {
        // the page crops the picture in its frame, so the place of the head is a share of the frame
        const frame = picture.offsetParent;
        const cover = picture.ownerDocument.createElement('div');
        Object.assign(cover.style, {
          position: 'absolute',
          left: `${x * 100}%`,
          top: `${y * 100}%`,
          width: `${width * 100}%`,
          height: `${height * 100}%`,
          borderRadius: '50%',
          backdropFilter: 'blur(7px)',
          maskImage: 'radial-gradient(closest-side, black 86%, transparent)',
        });
        frame.append(cover);
      }, head);
    }
    for (const part of Object.keys(film.posters)) {
      await shootTile(phone, phone.getByTestId(`now-part-${part}`), `${mark.name}-${part}`);
    }
    await phone.screenshot({ path: join(out, `${mark.name}-phone.png`) });
    if (film.note.at === mark.name) await typeNote(phone);
    if (index > marks.findIndex(({ name }) => name === film.note.at)) {
      await tab(phone, /^Results/)
        .first()
        .click();
      await phone.getByTestId(`result-${film.note.part}`).click();
      await phone.waitForTimeout(600);
      await shoot(phone.locator('[data-testid^="note-nt_"]'), `${mark.name}-note`);
    }
    for (const view of film.wide.filter((entry) => entry.mark === mark.name)) {
      await tab(wide, new RegExp(`^${view.tab}`))
        .first()
        .click();
      await wide.waitForTimeout(700);
      if (view.tab === 'Results') {
        await wide.getByTestId(`result-${film.note.part}`).click();
      }
      await pose(wide, film.posters);
      await wide.screenshot({ path: join(out, `wide-${view.name}.png`) });
    }
  }
} finally {
  await browser?.close();
  server?.kill();
}
if (errors.length > 0) throw new Error(`the page reported errors:\n${errors.join('\n')}`);
// What scenes.py shows. A part that is missing here would leave a hole in the film.
const steps = ['sources', 'plan', 'files', 'review'];
const needed = [
  ...['source', 'plan', 'first', 'drafts', 'review'].flatMap((mark) => [
    `${mark}-title`,
    // the job is not far enough for the other two steps at its first mark
    ...steps.slice(0, mark === 'source' ? 2 : 4).map((step) => `${mark}-step-${step}`),
  ]),
  ...['first-clip-1', 'drafts-clip-1', 'drafts-clip-2', 'drafts-clip-3'],
  ...['review-clip-1', 'review-clip-2', 'review-clip-3', 'player', 'note-note', 'fixed-note'],
  ...Array.from(
    { length: film.note.text.length + 1 },
    (_, letters) => `form-${String(letters).padStart(2, '0')}`,
  ),
];
const missing = needed.filter((name) => !shots.some((shot) => shot.name === name));
if (missing.length > 0) {
  throw new Error(`the page did not show: ${missing.join(', ')}; fix the locators in page.mjs`);
}
writeFileSync(join(out, 'shots.json'), `${JSON.stringify(shots, null, 1)}\n`);
process.stdout.write(`${JSON.stringify({ out, pictures: shots.length })}\n`);
