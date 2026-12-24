import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test as base } from '@playwright/test';
import { expect, openHood, serve, watchProblems } from './studio.js';

/*
 * A 3D run made with the built CLI as an agent makes one: scene3d.build with the test's fake
 * Blender (it exports a real cube GLB), recorded as v1 of a deliverable, and a scene3d.render
 * turntable (test-pattern frames from the fake) as v2. The review room shows v1 in the lazy 3D
 * view and v2 as a video, at a phone and a desktop size, under the page's strict policy.
 */

const repo = fileURLToPath(new URL('..', import.meta.url));
const FAKE_BLENDER = join(repo, 'test', 'fixtures', 'fake-blender', 'blender.mjs');

interface SceneRun {
  url: string;
  glb: string;
  turntable: string;
}

const test = base.extend<{ scene: SceneRun; problems: string[] }>({
  // eslint-disable-next-line no-empty-pattern
  scene: async ({}, use) => {
    const root = mkdtempSync(join(tmpdir(), 'mycs-e2e-scene3d-'));
    const home = join(root, 'home');
    const project = join(root, 'project');
    mkdirSync(home);
    mkdirSync(join(project, 'work', 'scene3d', 'product'), { recursive: true });
    writeFileSync(join(project, 'work', 'scene3d', 'product', 'scene.py'), 'import bpy\n');
    const env = { ...process.env, MY_CREATIVE_STUDIO_HOME: home, MYCS_BLENDER: FAKE_BLENDER };
    const mycs = (...args: string[]) => {
      const result = spawnSync(join(repo, 'bin', 'mycs'), args, {
        cwd: project,
        env,
        encoding: 'utf8',
      });
      expect(result.status, `mycs ${args.join(' ')}: ${result.stderr}`).toBe(0);
      return JSON.parse(result.stdout.trim().split('\n').at(-1) ?? '{}') as Record<string, unknown>;
    };
    mycs('init');
    mycs(
      ...['run', 'start', '--title', 'Product turntable', '--size', 'standard'],
      ...['--budget', '0', '--by', 'user'],
    );
    mycs('stage', 'W5');
    const glb = String(
      mycs('run', 'scene3d.build', '--script', 'work/scene3d/product/scene.py')['asset_id'],
    );
    mycs('version', 'add', 'product', '--asset', glb);
    const turntable = String(
      mycs(
        ...['run', 'scene3d.render', '--scene', glb, '--frames', '24', '--fps', '12'],
        ...['--width', '480', '--height', '480'],
      )['asset_id'],
    );
    mycs('version', 'add', 'product', '--asset', turntable);
    const server = await serve(project, home);
    await use({ url: server.url, glb, turntable });
    await server.stop();
    rmSync(root, { recursive: true, force: true });
  },
  problems: async ({ page }, use) => {
    const problems = await watchProblems(page);
    await use(problems);
    expect(problems, 'page errors, console errors and CSP violations').toEqual([]);
  },
});

test('a GLB version shows in the 3D view, loaded on demand, and the turntable as a video', async ({
  page,
  scene,
  problems,
}) => {
  const loaded: string[] = [];
  page.on('request', (request) => loaded.push(new URL(request.url()).pathname));
  await openHood(page, scene.url);
  const room = page.getByTestId('review-room');
  // The newest version, the turntable, plays as a video; the 3D view is not loaded for it.
  const video = room.getByTestId('review-player').locator('video');
  await expect(video).toBeVisible();
  await expect
    .poll(() => video.evaluate((element) => (element as { readyState: number }).readyState))
    .toBeGreaterThan(0);
  expect(loaded.filter((path) => path.includes('/ModelView-'))).toEqual([]);

  await room.getByRole('group', { name: 'Version' }).getByRole('button', { name: 'v1' }).click();
  const view = room.getByTestId('model-view');
  // The 3D chunk loads on this click; on a busy machine parsing it takes longer than 5 s. Its
  // size is held by the budget test, not by this wait.
  await expect(view).toBeVisible({ timeout: 20_000 });
  // React sets src as a property of the custom element, not as an attribute.
  expect(await view.evaluate((element) => (element as unknown as { src: string }).src)).toMatch(
    new RegExp(`${scene.glb}\\.glb$`),
  );
  // model-viewer fetched the GLB from the studio and drew it.
  await expect
    .poll(() => view.evaluate((element) => (element as unknown as { loaded: boolean }).loaded), {
      timeout: 20_000,
    })
    .toBe(true);
  expect(loaded.some((path) => path.includes('/ModelView-'))).toBe(true);
  expect(loaded.some((path) => path.endsWith(`${scene.glb}.glb`))).toBe(true);
  // The view fills its frame: a square on a desktop, the width of a phone.
  const box = (await view.boundingBox())!;
  expect(box.width).toBeGreaterThan(300);
  expect(box.height).toBeGreaterThan(300);
  // A 3D model takes the pointer to turn, so there is no pin layer over it.
  await expect(room.getByTestId('review-hit')).toHaveCount(0);
  await expect(room).toContainText('Drag to turn the model');
  // P still pins a note on the version, with no time and no region.
  await page.keyboard.press('p');
  const form = room.getByTestId('note-form');
  await form.getByLabel('Note for the agent').fill('Warmer key light on the front');
  await form.getByRole('button', { name: 'Pin note' }).click();
  await expect(room.getByTestId('review-notes')).toContainText('Warmer key light on the front');
  expect(problems).toEqual([]);
});
