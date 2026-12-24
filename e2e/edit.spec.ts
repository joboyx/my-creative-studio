import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test as base } from '@playwright/test';
import { expect, openHood, serve, watchProblems } from './studio.js';

/*
 * The edit track of an assembled version in the review room: a run made with the built CLI, as
 * an agent makes one (sources made with ffmpeg, an edit list, video.assemble), served by mycs
 * serve. MYCS_HW_VIDEO=0 keeps the encode the same on every machine.
 */

const repo = fileURLToPath(new URL('..', import.meta.url));

const test = base.extend<{ edit: { url: string }; problems: string[] }>({
  // eslint-disable-next-line no-empty-pattern
  edit: async ({}, use) => {
    const root = mkdtempSync(join(tmpdir(), 'mycs-e2e-edit-'));
    const home = join(root, 'home');
    const project = join(root, 'project');
    mkdirSync(home);
    mkdirSync(project);
    const env = { ...process.env, MY_CREATIVE_STUDIO_HOME: home, MYCS_HW_VIDEO: '0' };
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
    const ffmpeg = (...args: string[]) =>
      expect(spawnSync('ffmpeg', ['-v', 'error', ...args]).status).toBe(0);
    mycs('setup', '--yes', '--json');
    mycs('init');
    mycs(
      ...['run', 'start', '--title', 'Archive cut', '--size', 'standard'],
      ...['--budget', '5', '--by', 'user'],
    );
    mycs('stage', 'W5');
    ffmpeg(
      ...['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=4'],
      ...['-f', 'lavfi', '-i', 'sine=duration=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p'],
      ...['-c:a', 'aac', '-shortest', join(project, 'sources', 'pattern.mp4')],
    );
    ffmpeg(
      ...['-f', 'lavfi', '-i', 'color=c=0x2050c0:size=640x360', '-frames:v', '1'],
      join(project, 'sources', 'still.png'),
    );
    const add = (path: string, ...more: string[]) =>
      String(
        mycs('asset', 'add', path, '--licence', 'public-domain', '--source', 'lavfi', ...more)[
          'asset_id'
        ],
      );
    const clip = add('sources/pattern.mp4');
    const still = add('sources/still.png');
    writeFileSync(
      join(project, 'sources', 'cut.json'),
      JSON.stringify({
        size: { width: 640, height: 360 },
        fps: 30,
        clips: [
          { title: 'Field notes', duration: 2 },
          {
            asset: clip,
            in: 0,
            out: 3,
            label: 'Test pattern',
            transition: { type: 'crossfade', duration: 0.5 },
          },
          {
            asset: still,
            duration: 2,
            label: 'Blue still',
            transition: { type: 'dip', duration: 0.5 },
          },
        ],
      }),
    );
    const list = add('sources/cut.json', '--type', 'text');
    mycs('run', 'video.assemble', '--list', list, '--deliverable', 'cut');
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

test('an assembled version shows its edit track, and a clip moves the playhead to its start', async ({
  page,
  edit,
  problems,
}) => {
  expect(problems).toEqual([]);
  await openHood(page, edit.url);
  const room = page.getByTestId('review-room');
  const track = room.getByTestId('edit-track');
  await expect(track.getByRole('button')).toHaveText(['Field notes', 'Test pattern', 'Blue still']);
  await expect(track.getByRole('button').nth(1)).toHaveAccessibleName(
    'Clip 2, Video: Test pattern, 1.5–4.5 s, crossfade in',
  );
  await expect(track.getByRole('button').nth(0)).toHaveAttribute('aria-current', 'true');

  await track.getByRole('button', { name: /Blue still/ }).click();

  await expect(room.locator('.rv-clock')).toHaveText(/^0:04\.0 \//);
  await expect(track.getByRole('button').nth(2)).toHaveAttribute('aria-current', 'true');
  // In the dip, the clip going out is still playing, but only the clip coming in is current.
  await expect(track.getByRole('button').nth(1)).not.toHaveAttribute('aria-current');
});
