import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type KnownEvent, readAssets, readEvents } from '../src/core/index.js';
import { FAKE_TOOL_BUNDLE, cliRunner } from './cli/bundle.js';
import { type FakeProviders, makeFakeMedia, startFakeProviders } from './cli/fake-providers.js';
import { SLOW } from './slow.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

/*
 * The paid audio tools (music, sound effects, voice design, dubbing) through the test bundle,
 * whose provider URLs point at the local fake providers. No test reaches a real provider; the
 * keys below are made up.
 */

const KEYS = {
  REPLICATE_API_TOKEN: 'r8_test-token-0000000002',
  ELEVENLABS_API_KEY: 'el-test-key-0000000004',
};

let media: string;
let fake: FakeProviders;
let project: string;
let home: string;
let env: NodeJS.ProcessEnv;

beforeAll(async () => {
  media = makeTempDir('mycs-fake-media-');
  makeFakeMedia(media);
  fake = await startFakeProviders(media);
});

afterAll(async () => {
  await fake.close();
  removeTempDir(media);
});

beforeEach(() => {
  project = makeTempDir('mycs-paid-audio-');
  home = makeTempDir('mycs-paid-audio-home-');
  fake.reset();
  env = { MYCS_TEST_PROVIDER_URL: fake.url, ...KEYS };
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

/*
 * A run the user approved for money, with the promise locked on a model of the list.
 */
function approvedRun(provider: string, model: string, budget = '5'): void {
  cli.ok('init');
  cli.ok(
    'run',
    'start',
    '--title',
    'Trail teaser',
    '--size',
    'standard',
    '--budget',
    budget,
    '--by',
    'user',
  );
  cli.ok('stage', 'W1');
  cli.ok('gate', 'open', 'concept-and-budget', '--title', 'Approve the concept and budget?');
  cli.ok('gate', 'resolve', 'concept-and-budget', 'approve', '--by', 'user');
  cli.ok(
    ...['promise', 'lock', '--provider', provider, '--model', model],
    ...['--length', '30', '--format', '9:16', '--motion', 'generated'],
  );
}

/*
 * Adds a file of the fake media as a source asset and returns its id.
 */
function addSource(name: string, as: string): string {
  writeFileSync(join(project, 'sources', as), readFileSync(join(media, name)));
  return cli.ok(
    'asset',
    'add',
    `sources/${as}`,
    '--licence',
    'generated',
    '--source',
    'made for the test',
  )['asset_id'] as string;
}

const spendEvents = () =>
  (readEvents(project) as KnownEvent[]).filter((event) => event.type.startsWith('spend.'));
const run = (...args: string[]) => cli.start('run', ...args);
const written = (stdout: string, stderr: string) =>
  [
    readFileSync(join(project, '.my-creative-studio', 'events.jsonl'), 'utf8'),
    readFileSync(join(project, '.my-creative-studio', 'assets.jsonl'), 'utf8'),
    stdout,
    stderr,
  ].join('\n');

describe('paid music and sound effects', SLOW, () => {
  it('Replicate ElevenLabs Music: seconds sent as milliseconds, instrumental, settles the billed seconds', async () => {
    approvedRun('replicate', 'replicate-elevenlabs-music');
    fake.behaviour.replicateOutput = 'music.wav';
    fake.behaviour.billedAudioSeconds = 30;

    const result = await run(
      ...['music.generate', '--model', 'replicate-elevenlabs-music'],
      ...['--prompt', 'warm lo-fi beat, 85 bpm, soft keys', '--slot', 'bed'],
    );

    expect(result.status).toBe(0);
    expect(fake.seen[0]).toMatchObject({
      path: '/replicate/v1/models/elevenlabs/music/predictions',
      body: {
        input: {
          prompt: 'warm lo-fi beat, 85 bpm, soft keys',
          music_length_ms: 30000,
          force_instrumental: true,
          output_format: 'wav_cd_quality',
        },
      },
    });
    // Reserved 31 s (30 asked + 1 over) at $0.0083; settled the 30 s Replicate billed.
    expect(result.json).toMatchObject({
      type: 'audio',
      spend: { reserved_usd: 0.2573, settled_usd: 0.249, basis: 'provider' },
      checks: [
        { name: 'decodes', verdict: 'pass' },
        { name: 'duration', verdict: 'pass' },
      ],
    });
    const bed = String(result.json?.['asset_id']);
    expect(readAssets(project).at(-1)?.rights).toEqual({
      source: null,
      licence: 'unknown',
      ai_made: true,
      people: [],
    });
    // A local tool that only processes the generated bed keeps it AI-made.
    const cleaned = await run('audio.clean', '--source', bed);
    expect(cleaned.json).toMatchObject({ parents: [bed] });
    expect(readAssets(project).at(-1)?.rights.ai_made).toBe(true);
  });

  it('ElevenLabs Music direct: the model id and length in the body, settles the measured length', async () => {
    approvedRun('elevenlabs', 'elevenlabs-music-v1');

    const result = await run(
      ...['music.generate', '--model', 'elevenlabs-music-v1', '--prompt', 'calm piano bed'],
    );

    expect(result.status).toBe(0);
    expect(fake.seen[0]).toMatchObject({
      path: '/elevenlabs/v1/music?output_format=mp3_44100_128',
      body: {
        model_id: 'music_v1',
        prompt: 'calm piano bed',
        music_length_ms: 30000,
        force_instrumental: true,
      },
    });
    expect(fake.seen[0]?.headers['xi-api-key']).toBe(KEYS.ELEVENLABS_API_KEY);
    expect(result.json).toMatchObject({
      spend: { reserved_usd: 0.0775, settled_usd: 0.075, basis: 'cost_model' },
    });
    expect(readAssets(project).at(-1)?.rights.ai_made).toBe(true);
  });

  it('ElevenLabs Sound Effects: the prompt as text, the length always sent', async () => {
    approvedRun('elevenlabs', 'elevenlabs-sfx-v2');

    const result = await run(
      ...['sfx.generate', '--model', 'elevenlabs-sfx-v2', '--prompt', 'a door creaks open'],
      ...['--seconds', '3'],
    );

    expect(result.status).toBe(0);
    expect(fake.seen[0]).toMatchObject({
      path: '/elevenlabs/v1/sound-generation?output_format=mp3_44100_128',
      body: {
        model_id: 'eleven_text_to_sound_v2',
        text: 'a door creaks open',
        duration_seconds: 3,
      },
    });
    expect(result.json).toMatchObject({
      spend: { reserved_usd: 0.008, settled_usd: 0.006 },
      checks: [
        { name: 'decodes', verdict: 'pass' },
        { name: 'duration', verdict: 'pass' },
      ],
    });
    expect(readAssets(project).at(-1)?.rights.ai_made).toBe(true);
  });

  it('MMAudio foley: a pinned version with the clip as a data URI; keeps only the sound; settles the run time', async () => {
    approvedRun('replicate', 'replicate-mmaudio-v2');
    fake.behaviour.replicateOutput = 'foley.mp4';
    const clip = addSource('video.mp4', 'clip.mp4');

    const result = await run(
      ...['sfx.generate', '--model', 'replicate-mmaudio-v2', '--prompt', 'footsteps on gravel'],
      ...['--video', clip, '--seconds', '5'],
    );

    expect(result.status).toBe(0);
    expect(fake.seen[0]).toMatchObject({
      path: '/replicate/v1/predictions',
      body: {
        version: '62871fb59889b2d7c13777f08deb3b36bdff88f7e1d53a50ad7694548a41b484',
        input: {
          prompt: 'footsteps on gravel',
          video: expect.stringMatching(/^data:video\/mp4;base64,/),
          duration: 5,
          negative_prompt: 'music',
        },
      },
    });
    // Reserved a 300 s run at $0.000975; settled the 41.2 s run time the fake reports.
    expect(result.json).toMatchObject({
      type: 'audio',
      path: expect.stringMatching(/\.wav$/),
      parents: [clip],
      spend: { reserved_usd: 0.2925, settled_usd: 0.04017, basis: 'provider' },
      checks: [
        { name: 'decodes', verdict: 'pass' },
        { name: 'duration', verdict: 'pass' },
      ],
    });
    // The clip was not AI-made; the sound made for it is, and keeps the clip's licence and source.
    expect(readAssets(project).at(-1)?.rights).toEqual({
      source: 'made for the test',
      licence: 'generated',
      ai_made: true,
      people: [],
    });
  });

  it('MMAudio: a canceled prediction settles the run time it reported; a failed one is released', async () => {
    approvedRun('replicate', 'replicate-mmaudio-v2');
    fake.behaviour.replicateStatus = 'canceled';

    const canceled = await run(
      ...['sfx.generate', '--model', 'replicate-mmaudio-v2', '--prompt', 'rain on a tin roof'],
    );

    // Replicate bills a canceled run of a model priced by time for the time it ran: the fake
    // reports 41.2 s, at $0.000975 a second.
    expect(canceled.status).toBe(1);
    expect(spendEvents().at(-1)).toMatchObject({
      type: 'spend.settle',
      data: {
        usd: 0.04017,
        basis: 'provider',
        reason:
          'replicate prediction pred_1 was canceled (replicate job pred_1); the provider bills the usage it reported for it',
      },
    });

    fake.behaviour.replicateStatus = 'failed';
    const failed = await run(
      ...['sfx.generate', '--model', 'replicate-mmaudio-v2', '--prompt', 'rain on a tin roof'],
    );

    // A failed run costs nothing at Replicate, though it reports a run time too.
    expect(failed.status).toBe(1);
    expect(spendEvents().map((event) => event.type)).toEqual([
      'spend.reserve',
      'spend.settle',
      'spend.reserve',
      'spend.release',
    ]);
    expect(readAssets(project)).toEqual([]);
  });
});

describe('paid voice design and dubbing', SLOW, () => {
  it('voice design: designs, saves the first preview as a voice, records its voice id', async () => {
    approvedRun('elevenlabs', 'elevenlabs-voice-design-v2');
    const text =
      'Every trail starts with one step. This one starts at the river, where the fog sits low.';

    const result = await run(
      ...['speech.design', '--model', 'elevenlabs-voice-design-v2'],
      ...['--prompt', 'a calm older narrator, low and warm', '--text', text],
    );

    expect(result.status).toBe(0);
    expect(fake.seen.map((request) => request.path)).toEqual([
      '/elevenlabs/v1/text-to-voice/design',
      '/elevenlabs/v1/text-to-voice',
    ]);
    expect(fake.seen[0]?.body).toEqual({
      model_id: 'eleven_multilingual_ttv_v2',
      voice_description: 'a calm older narrator, low and warm',
      text,
    });
    expect(fake.seen[1]?.body).toMatchObject({ generated_voice_id: 'gen_1' });
    // 87 characters of preview text at $0.24 per 1000.
    expect(result.json).toMatchObject({
      type: 'audio',
      spend: { reserved_usd: 0.02088, settled_usd: 0.02088 },
    });
    expect(readAssets(project).at(-1)?.made.settings).toMatchObject({
      voice_id: 'voice_designed_1',
      generated_voice_ids: ['gen_1', 'gen_2', 'gen_3'],
    });
    expect(readAssets(project).at(-1)?.rights.ai_made).toBe(true);
  });

  it('dubbing: uploads the source as a form file, polls the job, reserves per started minute', async () => {
    approvedRun('elevenlabs', 'elevenlabs-dubbing');
    const voice = addSource('speech.wav', 'voice.wav');

    const result = await run(
      ...['speech.dub', '--model', 'elevenlabs-dubbing', '--source', voice, '--language', 'es'],
    );

    expect(result.status).toBe(0);
    expect(fake.seen.map((request) => `${request.method} ${request.path}`)).toEqual([
      'POST /elevenlabs/v1/dubbing',
      'GET /elevenlabs/v1/dubbing/dub_1',
      'GET /elevenlabs/v1/dubbing/dub_1/audio/es',
    ]);
    expect(fake.seen[0]?.body).toEqual({
      file: expect.stringMatching(/\.wav$/),
      target_lang: 'es',
    });
    // A 1 s source is one started minute at $2.20.
    expect(result.json).toMatchObject({
      type: 'audio',
      parents: [voice],
      spend: { reserved_usd: 2.2, settled_usd: 2.2 },
      checks: [
        { name: 'decodes', verdict: 'pass' },
        { name: 'duration', verdict: 'pass' },
      ],
    });
    expect(written(JSON.stringify(result.json), result.stderr)).not.toContain(
      KEYS.ELEVENLABS_API_KEY,
    );
    expect(readAssets(project).at(-1)?.rights.ai_made).toBe(true);
  });

  it('dubbing: a job that fails after it was taken settles the worst case with the job id', async () => {
    approvedRun('elevenlabs', 'elevenlabs-dubbing');
    fake.behaviour.dubStatus = 'failed';
    const voice = addSource('speech.wav', 'voice.wav');

    const result = await run(
      ...['speech.dub', '--model', 'elevenlabs-dubbing', '--source', voice, '--language', 'es'],
    );

    expect(result.status).toBe(1);
    expect(spendEvents().at(-1)).toMatchObject({
      type: 'spend.settle',
      data: { usd: 2.2, reason: expect.stringContaining('dub_1') },
    });
  });

  it('refuses a dub whose worst case is over the run budget, before any upload', async () => {
    approvedRun('elevenlabs', 'elevenlabs-dubbing', '1');
    const voice = addSource('speech.wav', 'voice.wav');

    const result = await run(
      ...['speech.dub', '--model', 'elevenlabs-dubbing', '--source', voice, '--language', 'es'],
    );

    expect(result).toMatchObject({ status: 3, json: { code: 'over_budget' } });
    expect(fake.seen).toEqual([]);
  });
});
