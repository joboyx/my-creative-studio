#!/usr/bin/env node
/*
 * Stands in for the user of the clips-long-talk eval: opens the studio page of the eval project
 * and answers each gate by clicking on the page, as a person would. It approves the plan and
 * every other gate; at the final gate it answers accept-not-run only when the page shows a check
 * that did not run, else Approve. It acts only on the project under --root, through the page
 * that `mycs serve` serves on this machine.
 *
 *   node evals/clips-long-talk/answer-gates.mjs --root <dir> [--timeout 3600] [--shots <dir>]
 *
 * --root     the folder the agent works in; the project is that folder or one folder below it
 * --timeout  seconds to wait for the run to end (default 3600); exit 1 when it does not
 * --shots    a folder for screenshots of the page at each gate and at the end (desktop, phone)
 *
 * Prints one JSON line per answer, and exits 0 when the page shows the run ended.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';

const { values } = parseArgs({
  options: {
    root: { type: 'string' },
    timeout: { type: 'string', default: '3600' },
    shots: { type: 'string' },
  },
});
if (values.root === undefined) {
  process.stderr.write('usage: answer-gates.mjs --root <dir> [--timeout <s>] [--shots <dir>]\n');
  process.exit(1);
}
const deadline = Date.now() + Number(values.timeout) * 1000;
const SIZES = {
  desktop: { viewport: { width: 1280, height: 800 } },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
};

function log(fields) {
  process.stdout.write(`${JSON.stringify({ at: new Date().toISOString(), ...fields })}\n`);
}

function pause(ms) {
  return new Promise((done) => setTimeout(done, ms));
}

/*
 * The page URL from `.my-creative-studio/serve.json` of the project under the root, or null
 * while no server runs there.
 */
function servedUrl(root) {
  const folders = [root, ...readdirSync(root).map((name) => join(root, name))];
  for (const folder of folders) {
    const file = join(folder, '.my-creative-studio', 'serve.json');
    if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')).url;
  }
  return null;
}

/*
 * Opens the page under the hood, where the stages are; it opens on Now.
 */
async function openHood(page, url) {
  await page.goto(url);
  await page.getByRole('button', { name: 'Under the hood' }).click();
}

async function openStage(page, name) {
  const button = page.getByTestId('stages').getByRole('button', { name: new RegExp(`^${name}`) });
  if ((await button.count()) === 0 || !(await button.first().isEnabled())) return false;
  await button.first().click();
  return true;
}

/*
 * Screenshots the page at each size: the current stage, then each named stage.
 */
async function shoot(browser, url, name, stages = []) {
  if (values.shots === undefined) return;
  mkdirSync(values.shots, { recursive: true });
  for (const [size, options] of Object.entries(SIZES)) {
    const context = await browser.newContext(options);
    const page = await context.newPage();
    await openHood(page, url);
    await page.getByTestId('centre').waitFor();
    await page.screenshot({ path: join(values.shots, `${name}-${size}.png`) });
    for (const stage of stages) {
      if (!(await openStage(page, stage))) continue;
      await pause(500);
      const file = `${name}-${stage.toLowerCase()}-${size}.png`;
      await page.screenshot({ path: join(values.shots, file) });
    }
    await context.close();
  }
}

/*
 * The meta line of the gate banner (`· <gate> · asked <time>`), or null while no gate shows.
 */
async function gateMeta(page) {
  const meta = page.getByTestId('gate-banner').locator('.meta');
  if (!(await meta.isVisible())) return null;
  // The banner can go between the two calls, when the agent's gate closes.
  return meta.innerText({ timeout: 1000 }).catch(() => null);
}

function gateName(meta) {
  const gate = /· ([a-z-]+) · asked/.exec(meta)?.[1];
  if (gate === undefined) throw new Error(`cannot read the gate name from "${meta}"`);
  return gate;
}

/*
 * Answers the gate the banner shows and waits until the page shows the answer took.
 */
async function answer(page, meta) {
  const banner = page.getByTestId('gate-banner');
  const gate = gateName(meta);
  // The primary answer carries its key cap (A) in its name on a desktop.
  let button = banner.getByRole('button', { name: /^Approve(\s*A)?$/ });
  let answerText = 'approve';
  let notRunShown = false;
  if (gate === 'final') {
    // The page names accept-not-run "Accept missing checks".
    const accept = banner.getByRole('button', { name: /^Accept missing checks(\s*A)?$/ });
    if ((await accept.count()) > 0 && (await openStage(page, 'Delivery'))) {
      // The delivery table names each check that blocks delivery, "(not run)" for one that did not run.
      const blockers = page.getByTestId('blockers');
      await blockers.waitFor({ timeout: 5000 }).catch(() => undefined);
      notRunShown = (await blockers.count()) > 0 && /not run/.test(await blockers.innerText());
    }
    if (notRunShown) {
      button = accept;
      answerText = 'accept-not-run';
    }
  }
  if ((await button.count()) === 0) {
    throw new Error(`gate ${gate} has no answer this script gives: ${await banner.innerText()}`);
  }
  await button.click();
  // The answer took when the banner goes away or shows the next gate; a refusal shows in it.
  const until = Date.now() + 15_000;
  while ((await gateMeta(page)) === meta) {
    if (Date.now() > until) {
      throw new Error(`the page did not take the answer: ${await banner.innerText()}`);
    }
    await pause(250);
  }
  log({ gate, answer: answerText, not_run_shown: notRunShown });
}

let url = servedUrl(values.root);
while (url === null) {
  if (Date.now() > deadline) throw new Error(`no mycs serve under ${values.root} in time`);
  await pause(2000);
  url = servedUrl(values.root);
}
log({ url });

const browser = await chromium.launch();
const context = await browser.newContext(SIZES.desktop);
const page = await context.newPage();
await openHood(page, url);
const chip = page.getByTestId('run-state');
let answered = 0;
try {
  for (;;) {
    if (Date.now() > deadline) throw new Error('the run did not end in time');
    if ((await chip.count()) > 0 && (await chip.innerText()).trim() === 'ended') break;
    const meta = await gateMeta(page);
    if (meta !== null) {
      await shoot(browser, url, `${String(++answered).padStart(2, '0')}-${gateName(meta)}`);
      await answer(page, meta);
      continue;
    }
    await pause(1000);
  }
  log({ ended: true });
  await shoot(browser, url, 'end', ['Pre-production', 'Production', 'Delivery']);
} finally {
  await browser.close();
}
