import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test as base } from '@playwright/test';
import { expect, serve, test as clips, watchProblems } from './studio.js';

/*
 * The audio views of the board, on a run made with the CLI as an agent makes one: a cleaned voice
 * and a mix (the real tools), the stems of a music bed and its beats (the real tools around the
 * fake Demucs and librosa runners of the test bundle, which `npm test` builds), served by
 * `mycs serve`.
 */

const repo = fileURLToPath(new URL('..', import.meta.url));
const TEST_BUNDLE = join(repo, 'dist', 'test', 'mycs.mjs');

/**
 * A served audio run and the asset ids the tests look for.
 */
interface AudioRun {
  url: string;
  mix: string;
  bed: string;
  beats: string;
}

const test = base.extend<{ audio: AudioRun; problems: string[] }>({
  // eslint-disable-next-line no-empty-pattern
  audio: async ({}, use) => {
    if (!existsSync(TEST_BUNDLE)) throw new Error('dist/test/mycs.mjs is missing: run npm test');
    const root = mkdtempSync(join(tmpdir(), 'mycs-e2e-audio-'));
    const home = join(root, 'home');
    const project = join(root, 'project');
    mkdirSync(home);
    mkdirSync(project);
    const env = { ...process.env, MY_CREATIVE_STUDIO_HOME: home, MYCS_FAKE_DEVICES: 'cpu' };
    const mycs = (...args: string[]) => {
      const result = spawnSync(process.execPath, [TEST_BUNDLE, ...args], {
        cwd: project,
        env,
        encoding: 'utf8',
      });
      expect(result.status, `mycs ${args.join(' ')}: ${result.stderr}`).toBe(0);
      return result.stdout.trim() === ''
        ? {}
        : (JSON.parse(result.stdout.trim().split('\n').at(-1)!) as Record<string, unknown>);
    };
    const source = (name: string, lavfi: string) => {
      const made = spawnSync('ffmpeg', [
        ...['-v', 'error', '-f', 'lavfi', '-i', lavfi],
        join(project, 'sources', name),
      ]);
      expect(made.status).toBe(0);
      return String(
        mycs('asset', 'add', `sources/${name}`, '--licence', 'generated', '--source', 'test')[
          'asset_id'
        ],
      );
    };
    mycs('setup', '--yes', '--json');
    mycs('init');
    mycs('run', 'start', '--title', 'Trail voice-over', '--size', 'quick');
    // A voice stand-in (a tone in words and pauses) and a pulsing music bed.
    const voice = source(
      'voice.wav',
      'aevalsrc=0.3*sin(2*PI*220*t)*lt(mod(t\\,1)\\,0.6)+0.01*(random(0)-0.5):d=6:s=48000',
    );
    const bed = source(
      'bed.wav',
      'aevalsrc=0.4*sin(2*PI*110*t)*exp(-8*mod(t\\,0.5))+0.1*sin(2*PI*440*t):d=8:s=44100',
    );
    const clean = String(
      mycs('run', 'audio.clean', '--source', voice, '--slot', 'voice')['asset_id'],
    );
    for (const stem of ['vocals', 'drums', 'accompaniment']) {
      mycs('run', 'audio.separate', '--source', bed, '--stem', stem, '--slot', 'stems');
    }
    const beats = String(
      mycs('run', 'audio.beats', '--source', bed, '--slot', 'beats')['asset_id'],
    );
    mkdirSync(join(project, 'work'), { recursive: true });
    writeFileSync(
      join(project, 'work', 'mix.json'),
      JSON.stringify({
        length_s: 8,
        tracks: [
          { asset: clean, role: 'voice', at: 1 },
          { asset: bed, role: 'music' },
        ],
      }),
    );
    const mix = String(
      mycs('run', 'audio.mix', '--spec', 'work/mix.json', '--slot', 'mix')['asset_id'],
    );
    mycs('stage', 'W3');
    const server = await serve(project, home);
    await use({ url: server.url, mix, bed, beats });
    await server.stop();
    rmSync(root, { recursive: true, force: true });
  },
  problems: async ({ page }, use) => {
    const problems = await watchProblems(page);
    await use(problems);
    expect(problems, 'page errors, console errors and CSP violations').toEqual([]);
  },
});

test('audio takes show as waveforms that play, stems grouped with mute and solo, beats as ticks', async ({
  page,
  audio,
  problems,
}, testInfo) => {
  expect(problems).toEqual([]);
  await page.goto(audio.url);
  const centre = page.getByTestId('centre');
  await expect(centre).toContainText('4 slots · 6 takes');

  // The mix: a waveform drawn from the file's own peaks, and a play button that plays it.
  const mix = page.getByTestId(`take-${audio.mix}`);
  const wave = mix.getByTestId('waveform');
  // The peaks load when a tile comes on screen; on a phone the board scrolls sideways to it.
  await wave.scrollIntoViewIfNeeded();
  await expect(wave).toHaveAttribute('data-peaks', 'drawn');
  await expect(mix).toContainText('ducking · pass');
  await mix.getByRole('button', { name: /^Play take/ }).click();
  await expect(mix.getByRole('button', { name: /^Pause take/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await mix.getByRole('button', { name: /^Pause take/ }).click();

  // The three stems of the bed: one tile, each stem with mute and solo.
  const stems = page.getByTestId(`stems-${audio.bed}`);
  await stems.scrollIntoViewIfNeeded();
  await expect(stems.getByTestId('waveform')).toHaveCount(3);
  for (const name of ['vocals', 'drums', 'accompaniment']) {
    await expect(stems.getByTestId(`stem-${name}`)).toBeVisible();
  }
  const solo = stems.getByRole('button', { name: 'Solo drums' });
  await solo.click();
  await expect(solo).toHaveAttribute('aria-pressed', 'true');
  const mute = stems.getByRole('button', { name: 'Mute vocals' });
  await mute.click();
  await expect(mute).toHaveAttribute('aria-pressed', 'true');
  await expect(stems).toContainText('stems_sum · pass');

  // The beats: the bed's waveform with 16 ticks (8 s at the fake tracker's 120 BPM).
  const beats = page.getByTestId(`take-${audio.beats}`).getByTestId('waveform');
  await beats.scrollIntoViewIfNeeded();
  await expect(beats).toHaveAttribute('data-beats', '16');
  await expect(beats).toHaveAttribute('data-peaks', 'drawn');

  await page.screenshot({ path: testInfo.outputPath('audio-board.png'), fullPage: true });
});

clips('a run with no audio never downloads the audio views', async ({ page, studio }) => {
  const scripts: string[] = [];
  page.on('request', (request) => {
    if (request.resourceType() === 'script') scripts.push(request.url());
  });
  await page.goto(studio.url);
  await page
    .getByTestId('stages')
    .getByRole('button', { name: /^Production/ })
    .click();
  await expect(page.getByTestId('centre')).toContainText('2 slots · 3 takes');
  expect(scripts.length).toBeGreaterThan(0);
  expect(scripts.filter((url) => /\/audio-[^/]*\.js$/.test(url))).toEqual([]);
});
