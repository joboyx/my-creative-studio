import { execFileSync } from 'node:child_process';
import { copyFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type KnownEvent, readAssets, readEvents } from '../src/core/index.js';
import { FAKE_TOOL_BUNDLE, cliRunner } from './cli/bundle.js';
import {
  type FakeProviders,
  TALK,
  makeFakeMedia,
  startFakeProviders,
  talking,
} from './cli/fake-providers.js';
import { SLOW } from './slow.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

/*
 * avatar.generate and video.lipsync through the test bundle: the provider URLs point at a local
 * fake of fal (test/cli/fake-providers.ts), and the face helper is a fake that returns a face
 * track the test writes (MYCS_FAKE_FACE). The duration, face and A/V sync checks are the real
 * ones, on the sound ffmpeg decodes from the fake talking-head video. The key is made up.
 */

const FAL_KEY = 'fal-test-key-0000000001';

let media: string;
let fake: FakeProviders;
let project: string;
let home: string;
let env: NodeJS.ProcessEnv;

beforeAll(async () => {
  media = makeTempDir('mycs-talk-media-');
  makeFakeMedia(media);
  fake = await startFakeProviders(media);
});

afterAll(async () => {
  await fake.close();
  removeTempDir(media);
});

beforeEach(() => {
  project = makeTempDir('mycs-talk-');
  home = makeTempDir('mycs-talk-home-');
  fake.reset();
  env = { MYCS_TEST_PROVIDER_URL: fake.url, FAL_KEY, MYCS_FAKE_FACE: faceTrack(0) };
});

afterEach(() => {
  removeTempDir(project);
  removeTempDir(home);
});

const cli = cliRunner({
  project: () => project,
  home: () => home,
  bundle: FAKE_TOOL_BUNDLE,
  env: () => env,
});

/**
 * Writes a face track like the face helper's for the fake talking head: a face in every frame,
 * and mouth motion that follows the syllables of its sound, `lagS` seconds late. Returns its path.
 */
function faceTrack(lagS: number, face = true): string {
  const frames = Array.from({ length: TALK.seconds * TALK.fps }, (_, index) => {
    const t = index / TALK.fps - lagS;
    const open = t >= 0 && talking(t);
    return { face, mouth: index === 0 || !face ? null : open ? 5 : 0.5 };
  });
  const file = join(project, `faces-${lagS}-${String(face)}.json`);
  writeFileSync(file, JSON.stringify({ fps: TALK.fps, frames }));
  return file;
}

function approvedRun(model: string): void {
  cli.ok('init');
  cli.ok(
    'run',
    'start',
    '--title',
    'Launch note',
    '--size',
    'standard',
    '--budget',
    '2',
    '--by',
    'user',
  );
  cli.ok('stage', 'W1');
  cli.ok('gate', 'open', 'concept-and-budget', '--title', 'Approve the concept and budget?');
  cli.ok('gate', 'resolve', 'concept-and-budget', 'approve', '--by', 'user');
  cli.ok(
    'promise',
    'lock',
    '--provider',
    // The model ids of the list start with their provider.
    model.split('-')[0] ?? 'fal',
    '--model',
    model,
    '--length',
    '3',
    '--format',
    '9:16',
    '--motion',
    'generated',
  );
}

function addSource(name: string, from: string): string {
  copyFileSync(join(media, from), join(project, 'sources', name));
  return cli.ok(
    'asset',
    'add',
    `sources/${name}`,
    '--licence',
    'generated',
    '--source',
    'made for the test',
  )['asset_id'] as string;
}

const run = (...args: string[]) => cli.start('run', ...args);
const spendEvents = () =>
  (readEvents(project) as KnownEvent[]).filter((event) => event.type.startsWith('spend.'));

describe('avatar.generate', SLOW, () => {
  it('uploads the voice to fal storage, sends the portrait inline, and measures the result', async () => {
    approvedRun('fal-kling-avatar-v2-standard');
    const portrait = addSource('portrait.png', 'image.png');
    const voice = addSource('voice.wav', 'voice.wav');

    const result = await run(
      'avatar.generate',
      '--model',
      'fal-kling-avatar-v2-standard',
      '--image',
      portrait,
      '--audio',
      voice,
      '--slot',
      'presenter-1',
    );

    expect(result.status, result.stderr).toBe(0);
    const [initiate, put, submit] = fake.seen;
    expect(initiate).toMatchObject({
      method: 'POST',
      path: '/fal-storage/storage/upload/initiate?storage_type=fal-cdn-v3',
      body: { content_type: 'audio/wav', file_name: expect.stringMatching(/\.wav$/) },
    });
    expect(initiate?.headers.authorization).toBe(`Key ${FAL_KEY}`);
    expect(put).toMatchObject({ method: 'PUT', path: expect.stringMatching(/^\/upload\//) });
    expect(put?.bytes).toBeGreaterThan(1000);
    // The upload URL is not the provider's: it carries no key.
    expect(put?.headers.authorization).toBeUndefined();
    expect(submit).toMatchObject({
      method: 'POST',
      path: '/fal/fal-ai/kling-video/ai-avatar/v2/standard',
      body: {
        image_url: expect.stringMatching(/^data:image\/png;base64,/),
        audio_url: expect.stringMatching(/^https:\/\/files\.example\/uploaded\/.+\.wav$/),
      },
    });
    // Reserved: the 3 s voice plus 1 s at $0.0562; settled on the measured length.
    const spend = result.json?.['spend'] as { reserved_usd: number; settled_usd: number };
    expect(spend.reserved_usd).toBeCloseTo(4 * 0.0562, 6);
    expect(spend.settled_usd).toBeCloseTo(3 * 0.0562, 2);
    expect(result.json).toMatchObject({
      type: 'video',
      parents: [portrait, voice],
      checks: [
        { name: 'decodes', verdict: 'pass' },
        { name: 'duration', verdict: 'pass' },
        { name: 'face', verdict: 'pass' },
        { name: 'av_sync', verdict: 'pass' },
      ],
    });
    const checks = (readEvents(project) as KnownEvent[]).filter((e) => e.type === 'check');
    expect(checks.find((e) => e.data.name === 'av_sync')?.data).toMatchObject({
      metric: 's',
      value: 0,
      threshold: '|offset| <= 0.08',
    });
    expect(checks.find((e) => e.data.name === 'face')?.data).toMatchObject({ value: 1 });
    // The portrait and voice came in as sources (not AI-made); the talking head is.
    expect(readAssets(project).at(-1)?.rights).toEqual({
      source: 'made for the test',
      licence: 'generated',
      ai_made: true,
      people: [],
    });
  });

  it('prices a resolution table on the voice length', async () => {
    approvedRun('fal-fabric-1.0');
    const portrait = addSource('portrait.png', 'image.png');
    const voice = addSource('voice.wav', 'voice.wav');

    const result = await run(
      'avatar.generate',
      '--model',
      'fal-fabric-1.0',
      '--image',
      portrait,
      '--audio',
      voice,
      '--resolution',
      '720p',
    );

    expect(result.status, result.stderr).toBe(0);
    expect(fake.seen[2]?.body).toMatchObject({ resolution: '720p' });
    expect((result.json?.['spend'] as { reserved_usd: number }).reserved_usd).toBeCloseTo(
      4 * 0.15,
      6,
    );
  });

  it('keeps the paid take when the face helper cannot run: face and sync are not_run', async () => {
    approvedRun('fal-kling-avatar-v2-standard');
    delete env['MYCS_FAKE_FACE'];
    const portrait = addSource('portrait.png', 'image.png');
    const voice = addSource('voice.wav', 'voice.wav');

    const result = await run(
      'avatar.generate',
      '--model',
      'fal-kling-avatar-v2-standard',
      '--image',
      portrait,
      '--audio',
      voice,
    );

    expect(result.status, result.stderr).toBe(0);
    expect(result.json).toMatchObject({
      checks: [
        { name: 'decodes', verdict: 'pass' },
        { name: 'duration', verdict: 'pass' },
        { name: 'face', verdict: 'not_run' },
        { name: 'av_sync', verdict: 'not_run' },
      ],
    });
    expect(spendEvents().map((event) => event.type)).toEqual(['spend.reserve', 'spend.settle']);
  });

  it('releases the call when the upload fails before any job starts', async () => {
    approvedRun('fal-kling-avatar-v2-standard');
    const portrait = addSource('portrait.png', 'image.png');
    const voice = addSource('voice.wav', 'voice.wav');
    fake.behaviour.submitStatus = 500;

    const result = await run(
      'avatar.generate',
      '--model',
      'fal-kling-avatar-v2-standard',
      '--image',
      portrait,
      '--audio',
      voice,
    );

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr.trim().split('\n').at(-1) ?? '')).toMatchObject({
      error: expect.stringMatching(/^the upload of .+\.wav to fal failed: fal answered 500/),
    });
    expect(fake.seen.map((seen) => seen.path)).toEqual([
      '/fal-storage/storage/upload/initiate?storage_type=fal-cdn-v3',
    ]);
    expect(spendEvents().map((event) => event.type)).toEqual(['spend.reserve', 'spend.release']);
    expect(readAssets(project).some((record) => record.made.tool === 'avatar.generate')).toBe(
      false,
    );
  });

  it('refuses a portrait that is not an image before it reserves anything', async () => {
    approvedRun('fal-kling-avatar-v2-standard');
    const voice = addSource('voice.wav', 'voice.wav');

    const result = await run(
      'avatar.generate',
      '--model',
      'fal-kling-avatar-v2-standard',
      '--image',
      voice,
      '--audio',
      voice,
    );

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr.trim().split('\n').at(-1) ?? '')).toEqual({
      error: '--image must be an image asset',
      hint: 'pass the id of an image asset',
    });
    expect(fake.seen).toEqual([]);
  });
});

describe('Replicate talking heads', SLOW, () => {
  it('sends a small file inline, uploads a large one to the Files API, and settles the billed seconds', async () => {
    env['REPLICATE_API_TOKEN'] = 'r8_test-token-0000000002';
    approvedRun('replicate-kling-avatar-v2');
    // A 3 s voice at 96 kHz stereo: over the 1 MB that Replicate takes inline.
    execFileSync('ffmpeg', [
      ...['-v', 'error', '-i', join(media, 'voice.wav'), '-ar', '96000', '-ac', '2'],
      join(project, 'sources', 'voice-hd.wav'),
    ]);
    const portrait = addSource('portrait.png', 'image.png');
    const voice = cli.ok(
      'asset',
      'add',
      'sources/voice-hd.wav',
      '--licence',
      'generated',
      '--source',
      'made for the test',
    )['asset_id'] as string;
    fake.behaviour.billedSeconds = 3;

    const result = await run(
      'avatar.generate',
      '--model',
      'replicate-kling-avatar-v2',
      '--image',
      portrait,
      '--audio',
      voice,
      '--quality',
      'pro',
    );

    expect(result.status, result.stderr).toBe(0);
    const [upload, create] = fake.seen;
    expect(upload).toMatchObject({ method: 'POST', path: '/replicate/v1/files' });
    expect(upload?.headers['content-type']).toMatch(/^multipart\/form-data; boundary=/);
    expect(upload?.bytes).toBeGreaterThan(1024 * 1024);
    expect(create?.body).toEqual({
      input: {
        image: expect.stringMatching(/^data:image\/png;base64,/),
        audio: `${fake.url}/replicate/v1/files/file_1`,
        mode: 'pro',
      },
    });
    // Reserved on the 3 s voice plus 1 s at $0.11; settled on the 3 s Replicate billed.
    expect(result.json?.['spend']).toMatchObject({
      reserved_usd: 0.44,
      settled_usd: 0.33,
      basis: 'provider',
    });
    expect(result.json).toMatchObject({
      checks: [
        { name: 'decodes', verdict: 'pass' },
        { name: 'duration', verdict: 'pass' },
        { name: 'face', verdict: 'pass' },
        { name: 'av_sync', verdict: 'pass' },
      ],
    });
  });
});

describe('video.lipsync', SLOW, () => {
  it('uploads footage and voice, prices the flat minimum, and fails a late mouth', async () => {
    approvedRun('fal-latentsync');
    env['MYCS_FAKE_FACE'] = faceTrack(0.2);
    const footage = addSource('footage.mp4', 'talking.mp4');
    const voice = addSource('voice.wav', 'voice.wav');

    const result = await run(
      'video.lipsync',
      '--model',
      'fal-latentsync',
      '--video',
      footage,
      '--audio',
      voice,
      '--seed',
      '7',
    );

    expect(result.status, result.stderr).toBe(0);
    const uploads = fake.seen.filter((seen) => seen.path.startsWith('/fal-storage/'));
    expect(uploads.map((seen) => seen.body?.['content_type']).sort()).toEqual([
      'audio/wav',
      'video/mp4',
    ]);
    expect(fake.seen.find((seen) => seen.path === '/fal/fal-ai/latentsync')?.body).toEqual({
      video_url: expect.stringMatching(/\.mp4$/),
      audio_url: expect.stringMatching(/\.wav$/),
      seed: 7,
      loop_mode: 'loop',
    });
    // 3 s at $0.005 is under the $0.20 minimum.
    expect(result.json?.['spend']).toMatchObject({ reserved_usd: 0.2, settled_usd: 0.2 });
    expect(result.json).toMatchObject({
      parents: [footage, voice],
      checks: [
        { name: 'decodes', verdict: 'pass' },
        { name: 'duration', verdict: 'pass' },
        { name: 'face', verdict: 'pass' },
        { name: 'av_sync', verdict: 'fail' },
      ],
    });
    const sync = (readEvents(project) as KnownEvent[]).find(
      (e) => e.type === 'check' && e.data.name === 'av_sync',
    );
    expect(sync?.data).toMatchObject({
      value: 0.2,
      evidence: expect.stringMatching(/^the mouth moves after the sound/),
    });
    // Real footage with a redrawn mouth is AI-made.
    expect(readAssets(project).at(-1)?.rights.ai_made).toBe(true);
  });

  it('fails the face check when no face shows', async () => {
    approvedRun('fal-sync-lipsync-2');
    env['MYCS_FAKE_FACE'] = faceTrack(0, false);
    const footage = addSource('footage.mp4', 'talking.mp4');
    const voice = addSource('voice.wav', 'voice.wav');

    const result = await run(
      'video.lipsync',
      '--model',
      'fal-sync-lipsync-2',
      '--video',
      footage,
      '--audio',
      voice,
    );

    expect(result.status, result.stderr).toBe(0);
    expect(
      fake.seen.find((seen) => seen.path === '/fal/fal-ai/sync-lipsync/v2')?.body,
    ).toMatchObject({ model: 'lipsync-2', sync_mode: 'cut_off' });
    expect(result.json).toMatchObject({
      checks: [
        { name: 'decodes', verdict: 'pass' },
        { name: 'duration', verdict: 'pass' },
        { name: 'face', verdict: 'fail' },
        { name: 'av_sync', verdict: 'not_run' },
      ],
    });
  });
});
