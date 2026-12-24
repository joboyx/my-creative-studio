import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type KnownEvent, fold, readAssets, readEvents } from '../src/core/index.js';
import { FAKE_TOOL_BUNDLE, cliRunner } from './cli/bundle.js';
import { type FakeProviders, makeFakeMedia, startFakeProviders } from './cli/fake-providers.js';
import { SLOW } from './slow.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

/*
 * The paid tools through the test bundle, whose provider URLs point at a local fake of the five
 * provider APIs (test/cli/fake-providers.ts). No test reaches a real provider: the test
 * environment holds no real key (test/no-provider-keys.ts), and the keys below are made up.
 */

const KEYS = {
  FAL_KEY: 'fal-test-key-0000000001',
  REPLICATE_API_TOKEN: 'r8_test-token-0000000002',
  OPENAI_API_KEY: 'sk-test-openai-0000000003',
  ELEVENLABS_API_KEY: 'el-test-key-0000000004',
  GEMINI_API_KEY: 'gm-test-key-0000000005',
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
  project = makeTempDir('mycs-paid-');
  home = makeTempDir('mycs-paid-home-');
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

/**
 * A run the user approved for money, with the promise locked on a model of the list.
 */
function approvedRun(provider: string, model: string, budget = '2'): void {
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
    'promise',
    'lock',
    '--provider',
    provider,
    '--model',
    model,
    '--length',
    '5',
    '--format',
    '9:16',
    '--motion',
    'generated',
  );
}

const events = () => readEvents(project) as KnownEvent[];
const spendEvents = () => events().filter((event) => event.type.startsWith('spend.'));
const state = () => fold(readEvents(project));

// The paid tool runs while the fake server answers, so it runs without blocking this process.
const run = (...args: string[]) => cli.start('run', ...args);

function expectNoKeyWritten(stdout: string, stderr: string): void {
  const written = [
    readFileSync(join(project, '.my-creative-studio', 'events.jsonl'), 'utf8'),
    readFileSync(join(project, '.my-creative-studio', 'assets.jsonl'), 'utf8'),
    stdout,
    stderr,
  ].join('\n');
  for (const key of Object.values(KEYS)) expect(written).not.toContain(key);
}

describe('paid tools through each adapter', SLOW, () => {
  it('OpenAI image: announces, reserves the worst case, calls, settles, records the take', async () => {
    approvedRun('openai', 'openai-gpt-image-2');

    const result = await run(
      'image.generate',
      '--model',
      'openai-gpt-image-2',
      '--prompt',
      'a red shoe',
      '--slot',
      'frame-1',
    );

    expect(result.status).toBe(0);
    expect(JSON.parse(result.stderr.trim())).toEqual({
      paid_call: {
        call: expect.stringMatching(/^sp_/),
        provider: 'openai',
        model: 'openai-gpt-image-2',
        // $0.006 for a low 1024x1024 image, plus the 10-byte prompt and the 200-token margin
        // per request at $5 per 1M tokens.
        reserved_usd: 0.00705,
      },
    });
    const call = (result.json?.['spend'] as { call: string }).call;
    // Settled from the reported usage: 12 text tokens at $5 and 196 image tokens at $30 per 1M.
    expect(result.json).toMatchObject({
      type: 'image',
      cost_usd: 0.00594,
      checks: [{ name: 'decodes', verdict: 'pass' }],
      spend: { call, reserved_usd: 0.00705, settled_usd: 0.00594, basis: 'provider' },
    });
    const [request] = fake.seen;
    expect(request).toMatchObject({
      method: 'POST',
      path: '/openai/v1/images/generations',
      body: {
        model: 'gpt-image-2',
        prompt: 'a red shoe',
        size: '1024x1024',
        quality: 'low',
        n: 1,
        output_format: 'png',
      },
    });
    expect(request?.headers.authorization).toBe(`Bearer ${KEYS.OPENAI_API_KEY}`);
    expect(spendEvents().map((event) => [event.type, event.data])).toEqual([
      [
        'spend.reserve',
        {
          call,
          provider: 'openai',
          model: 'gpt-image-2',
          capability: 'image.generate',
          owner: { pid: expect.any(Number), host: expect.any(String) },
          usd: 0.00705,
        },
      ],
      ['spend.settle', { call, usd: 0.00594, basis: 'provider' }],
    ]);
    const record = readAssets(project).at(-1);
    expect(record).toMatchObject({
      cost_usd: 0.00594,
      made: {
        tool: 'image.generate',
        provider: 'openai',
        model: 'gpt-image-2',
        prompt: 'a red shoe',
        deterministic: false,
        call,
        settings: {
          model: 'openai-gpt-image-2',
          size: '1024x1024',
          quality: 'low',
          output_size: '64x64',
          provider_usage: { input_tokens: 12, output_tokens: 196, total_tokens: 208 },
        },
      },
      // Made by a generative model from no asset: AI-made, with no licence the studio could know.
      rights: { source: null, licence: 'unknown', ai_made: true, people: [] },
    });
    expect(state().spend).toMatchObject({ settledUsd: 0.00594, reservedUsd: 0 });
    expectNoKeyWritten(JSON.stringify(result.json), result.stderr);
  });

  it('fal image: queue submit, status, result; the seed comes from fal', async () => {
    approvedRun('fal', 'fal-flux-schnell');

    const result = await run(
      'image.generate',
      '--model',
      'fal-flux-schnell',
      '--prompt',
      'wet rock',
    );

    expect(result.status).toBe(0);
    expect(fake.seen.map((request) => `${request.method} ${request.path}`)).toEqual([
      'POST /fal/fal-ai/flux/schnell',
      'GET /fal/status/fal-ai%2Fflux%2Fschnell',
      'GET /fal/result/fal-ai%2Fflux%2Fschnell',
      'GET /files/image.png',
    ]);
    expect(fake.seen[0]?.headers.authorization).toBe(`Key ${KEYS.FAL_KEY}`);
    expect(fake.seen[0]?.body).toEqual({
      prompt: 'wet rock',
      image_size: 'square_hd',
      num_images: 1,
      output_format: 'png',
    });
    expect(result.json).toMatchObject({ spend: { reserved_usd: 0.006, settled_usd: 0.006 } });
    expect(readAssets(project).at(-1)?.made).toMatchObject({ provider: 'fal', seed: 7 });
  });

  /**
   * Adds the fixture image as a source and returns its asset id.
   */
  function sourceImage(name: string): string {
    writeFileSync(join(project, 'sources', name), readFileSync(join(media, 'image.png')));
    return cli.ok('asset', 'add', `sources/${name}`, '--licence', 'own', '--source', 'the test')[
      'asset_id'
    ] as string;
  }

  it('fal image edit: sends the image as a data URI, settles the per-image price', async () => {
    approvedRun('fal', 'fal-flux-kontext-pro');
    const photo = sourceImage('photo.png');

    const result = await run(
      'image.edit',
      '--model',
      'fal-flux-kontext-pro',
      '--image',
      photo,
      '--prompt',
      'make the sky dusk',
      '--slot',
      'hero',
    );

    expect(result.status).toBe(0);
    expect(fake.seen.map((request) => `${request.method} ${request.path}`)).toEqual([
      'POST /fal/fal-ai/flux-pro/kontext',
      'GET /fal/status/fal-ai%2Fflux-pro%2Fkontext',
      'GET /fal/result/fal-ai%2Fflux-pro%2Fkontext',
      'GET /files/image.png',
    ]);
    expect(fake.seen[0]?.body).toEqual({
      prompt: 'make the sky dusk',
      image_url: expect.stringMatching(/^data:image\/png;base64,/),
      num_images: 1,
      output_format: 'png',
    });
    expect(result.json).toMatchObject({
      type: 'image',
      parents: [photo],
      checks: [{ name: 'decodes', verdict: 'pass' }],
      spend: { reserved_usd: 0.04, settled_usd: 0.04 },
    });
    // The edit of a photo the user owns keeps its licence and source, and is AI-made.
    expect(readAssets(project).at(-1)?.rights).toEqual({
      source: 'the test',
      licence: 'own',
      ai_made: true,
      people: [],
    });
  });

  it('fal inpaint: sends image and mask, prices whole megapixels of the input', async () => {
    approvedRun('fal', 'fal-flux-pro-fill');
    const photo = sourceImage('photo.png');
    const mask = sourceImage('mask.png');

    const result = await run(
      'image.edit',
      '--model',
      'fal-flux-pro-fill',
      '--image',
      photo,
      '--mask',
      mask,
      '--prompt',
      'a red kite',
    );

    expect(result.status).toBe(0);
    expect(fake.seen[0]?.path).toBe('/fal/fal-ai/flux-pro/v1/fill');
    expect(fake.seen[0]?.body).toMatchObject({
      prompt: 'a red kite',
      image_url: expect.stringMatching(/^data:image\/png;base64,/),
      mask_url: expect.stringMatching(/^data:image\/png;base64,/),
    });
    // The 64x64 input rounds up to one megapixel: $0.05.
    expect(result.json).toMatchObject({
      parents: [photo, mask],
      spend: { reserved_usd: 0.05, settled_usd: 0.05 },
    });
    const missing = await run(
      'image.edit',
      '--model',
      'fal-flux-pro-fill',
      '--image',
      photo,
      '--prompt',
      'x',
    );
    expect(missing.status).toBe(1);
  });

  it('fal text to video: reserves the overrun, settles the measured length', async () => {
    approvedRun('fal', 'fal-minimax-h3-max-turbo');

    const result = await run(
      'video.generate',
      '--model',
      'fal-minimax-h3-max-turbo',
      '--prompt',
      'a runner',
      '--seconds',
      '5',
      '--resolution',
      '480P',
      '--aspect',
      '9:16',
    );

    expect(result.status).toBe(0);
    expect(fake.seen[0]?.body).toEqual({
      prompt: 'a runner',
      duration: 5,
      aspect_ratio: '9:16',
      resolution: '480P',
      prompt_expansion_mode: 'balanced',
    });
    expect(result.json).toMatchObject({
      type: 'video',
      checks: [
        { name: 'decodes', verdict: 'pass' },
        { name: 'duration', verdict: 'pass' },
      ],
      spend: { reserved_usd: 0.1425, settled_usd: 0.125, basis: 'cost_model' },
    });
    expect(readAssets(project).at(-1)?.rights.ai_made).toBe(true);
  });

  it('Replicate image to video: sends the image as a data URI, polls, settles the measured length', async () => {
    approvedRun('replicate', 'replicate-wan-2.1-i2v-480p');
    writeFileSync(join(project, 'sources', 'frame.png'), readFileSync(join(media, 'image.png')));
    const frame = cli.ok(
      'asset',
      'add',
      'sources/frame.png',
      '--licence',
      'generated',
      '--source',
      'a frame made for the test',
    )['asset_id'] as string;

    const result = await run(
      'video.generate',
      '--model',
      'replicate-wan-2.1-i2v-480p',
      '--image',
      frame,
      '--prompt',
      'the shoe lands',
      '--aspect',
      '9:16',
      '--slot',
      'shot-1',
    );

    expect(result.status).toBe(0);
    const [create, poll] = fake.seen;
    expect(create?.path).toBe('/replicate/v1/models/wavespeedai/wan-2.1-i2v-480p/predictions');
    expect(create?.headers.authorization).toBe(`Bearer ${KEYS.REPLICATE_API_TOKEN}`);
    expect(create?.body).toEqual({
      input: {
        prompt: 'the shoe lands',
        image: expect.stringMatching(/^data:image\/png;base64,/),
        aspect_ratio: '9:16',
        fast_mode: 'Balanced',
      },
    });
    expect(poll?.path).toBe('/replicate/v1/predictions/pred_1');
    // The fixture video is 5 s: 5 x $0.09.
    expect(result.json).toMatchObject({
      parents: [frame],
      spend: { reserved_usd: 0.545625, settled_usd: 0.45, basis: 'cost_model' },
    });
    // The record keeps what was made: the 320x240 file is nearest 16:9, though 9:16 was sent.
    expect(readAssets(project).at(-1)?.made.settings).toMatchObject({
      aspect: '16:9',
      output_size: '320x240',
      provider_usage: { prediction: 'pred_1', predict_time: 41.2 },
    });
  });

  it('Replicate video: settles the seconds Replicate reports it billed', async () => {
    approvedRun('replicate', 'replicate-seedance-1-lite');
    fake.behaviour.billedSeconds = 4.2;

    const result = await run(
      'video.generate',
      '--model',
      'replicate-seedance-1-lite',
      '--prompt',
      'a runner',
      '--seconds',
      '5',
    );

    expect(result.status).toBe(0);
    // 4.2 s billed at $0.018 per second of 480p, not the 5 s of the file.
    expect(result.json).toMatchObject({
      spend: { reserved_usd: 0.108, settled_usd: 0.0756, basis: 'provider' },
    });
  });

  it('ElevenLabs speech: voice in the path, xi-api-key header, priced per character', async () => {
    approvedRun('openai', 'openai-gpt-image-2');

    const result = await run(
      'speech.generate',
      '--model',
      'elevenlabs-flash-v2.5',
      '--text',
      'Built for wet trails.',
    );

    expect(result.status).toBe(0);
    expect(fake.seen[0]).toMatchObject({
      path: '/elevenlabs/v1/text-to-speech/JBFqnCBsd6RMkjVDRZzb?output_format=mp3_44100_128',
      body: { model_id: 'eleven_flash_v2_5', text: 'Built for wet trails.' },
    });
    expect(fake.seen[0]?.headers['xi-api-key']).toBe(KEYS.ELEVENLABS_API_KEY);
    // 21 characters at $0.04 per 1000.
    expect(result.json).toMatchObject({
      type: 'audio',
      spend: { reserved_usd: 0.00084, settled_usd: 0.00084 },
      checks: [
        { name: 'decodes', verdict: 'pass' },
        { name: 'duration', verdict: 'pass' },
      ],
    });
    expect(readAssets(project).at(-1)?.rights.ai_made).toBe(true);
  });

  it('Gemini image: x-goog-api-key header, image config, inline image', async () => {
    approvedRun('google', 'google-gemini-3.1-flash-image');

    const result = await run(
      'image.generate',
      '--model',
      'google-gemini-3.1-flash-image',
      '--prompt',
      'a trail',
      '--aspect',
      '9:16',
    );

    expect(result.status).toBe(0);
    expect(fake.seen[0]).toMatchObject({
      path: '/google/v1beta/models/gemini-3.1-flash-image:generateContent',
      body: {
        contents: [{ parts: [{ text: 'a trail' }] }],
        generationConfig: {
          responseModalities: ['IMAGE'],
          imageConfig: { aspectRatio: '9:16', imageSize: '1K' },
        },
      },
    });
    expect(fake.seen[0]?.headers['x-goog-api-key']).toBe(KEYS.GEMINI_API_KEY);
    expect(result.json).toMatchObject({ spend: { reserved_usd: 0.067, settled_usd: 0.067 } });
  });
});

describe('paid tool refusals', SLOW, () => {
  it('refuses before the concept and budget gate passes, and calls no provider', async () => {
    cli.ok('init');
    cli.ok('run', 'start', '--title', 'T', '--size', 'standard', '--budget', '2', '--by', 'user');

    const result = await run('image.generate', '--model', 'openai-gpt-image-2', '--prompt', 'x');

    expect(result.status).toBe(3);
    expect(result.json).toMatchObject({ refused: true, code: 'concept_gate_not_passed' });
    expect(fake.seen).toEqual([]);
    expect(spendEvents()).toEqual([]);
  });

  it('refuses before the promise is locked', async () => {
    cli.ok('init');
    cli.ok('run', 'start', '--title', 'T', '--size', 'standard', '--budget', '2', '--by', 'user');
    cli.ok('stage', 'W1');
    cli.ok('gate', 'open', 'concept-and-budget', '--title', 'Approve?');
    cli.ok('gate', 'resolve', 'concept-and-budget', 'approve', '--by', 'user');

    const result = await run('image.generate', '--model', 'openai-gpt-image-2', '--prompt', 'x');

    expect(result.status).toBe(3);
    expect(result.json).toMatchObject({ refused: true, code: 'promise_not_locked' });
    expect(fake.seen).toEqual([]);
  });

  it('refuses a model swap with exit 3 and names the gate to reopen', async () => {
    approvedRun('openai', 'openai-gpt-image-2');

    const result = await run(
      'image.generate',
      '--model',
      'replicate-flux-schnell',
      '--prompt',
      'x',
    );

    expect(result.status).toBe(3);
    expect(result.json).toEqual({
      refused: true,
      code: 'promise_mismatch',
      message:
        'The locked promise is openai/openai-gpt-image-2; replicate/replicate-flux-schnell would swap it ($0.003 for replicate refused). Use the promised model, or reopen the gate: lock the new promise (mycs promise lock --provider <provider> --model <model> --length <s> --format <format> --motion <motion>), then ask the user at the concept-and-budget gate.',
    });
    expect(fake.seen).toEqual([]);
  });

  it('refuses the swapped model until the user approves again, then runs it', async () => {
    approvedRun('openai', 'openai-gpt-image-2');
    const lock = cli.ok(
      'promise',
      'lock',
      '--provider',
      'replicate',
      '--model',
      'replicate-flux-schnell',
      '--length',
      '5',
      '--format',
      '9:16',
      '--motion',
      'generated',
    );
    expect(lock).toMatchObject({ swap: true, needs: 'concept-and-budget' });

    const held = await run('image.generate', '--model', 'replicate-flux-schnell', '--prompt', 'x');
    expect(held.json).toMatchObject({ code: 'promise_swapped' });

    cli.ok('gate', 'open', 'concept-and-budget', '--title', 'Approve the new model?');
    cli.ok('gate', 'resolve', 'concept-and-budget', 'approve', '--by', 'user');
    fake.reset();
    // The fake answers a Replicate image prediction with its video file; the run only needs a file.
    const allowed = await run(
      'image.generate',
      '--model',
      'replicate-flux-schnell',
      '--prompt',
      'x',
    );
    expect(allowed.status).toBe(0);
  });

  it('refuses a call whose worst case is over the run budget', async () => {
    approvedRun('openai', 'openai-gpt-image-2', '0.005');

    const result = await run('image.generate', '--model', 'openai-gpt-image-2', '--prompt', 'x');

    expect(result).toMatchObject({ status: 3, json: { code: 'over_budget' } });
    expect(fake.seen).toEqual([]);
  });

  it('refuses a call over the provider cap of the home settings', async () => {
    writeFileSync(join(home, 'settings.json'), JSON.stringify({ spend_caps: { openai: 0.01 } }));
    approvedRun('openai', 'openai-gpt-image-2');

    const first = await run(
      'image.generate',
      '--model',
      'openai-gpt-image-2',
      '--prompt',
      'x',
      '--quality',
      'low',
    );
    const second = await run('image.generate', '--model', 'openai-gpt-image-2', '--prompt', 'x');

    expect(first.status).toBe(0);
    expect(second.json).toMatchObject({ refused: true, code: 'over_provider_cap' });
    expect(fake.seen).toHaveLength(1);
  });

  it('stops production after two takes of a slot fail their checks', async () => {
    approvedRun('openai', 'openai-gpt-image-2');
    fake.behaviour.openaiImage = Buffer.from('not an image').toString('base64');

    for (const take of ['take 1', 'take 2']) {
      const failed = await run(
        'image.generate',
        '--model',
        'openai-gpt-image-2',
        '--prompt',
        'x',
        '--slot',
        'frame-1',
      );
      expect(failed.json, take).toMatchObject({ checks: [{ name: 'decodes', verdict: 'fail' }] });
    }
    const third = await run(
      'image.generate',
      '--model',
      'openai-gpt-image-2',
      '--prompt',
      'x',
      '--slot',
      'frame-1',
    );

    expect(third.status).toBe(3);
    expect(third.json).toMatchObject({ refused: true, code: 'production_stopped' });
    expect(third.json?.['message']).toContain('The last 2 takes for frame-1 failed their checks');
    expect(fake.seen).toHaveLength(2);
  });

  it('fails with exit 1 and names the variable when the provider has no key; nothing is reserved', async () => {
    approvedRun('openai', 'openai-gpt-image-2');
    delete env['OPENAI_API_KEY'];

    const result = await run('image.generate', '--model', 'openai-gpt-image-2', '--prompt', 'x');

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr)).toEqual({
      error: 'no key for openai',
      hint: 'set OPENAI_API_KEY in the environment, or keys_command in the home settings.json',
    });
    expect(spendEvents()).toEqual([]);
  });

  it('takes the key from keys_command of the home settings', async () => {
    writeFileSync(
      join(home, 'settings.json'),
      JSON.stringify({ keys_command: "printf 'OPENAI_API_KEY=sk-from-command-0000000009\\n'" }),
    );
    approvedRun('openai', 'openai-gpt-image-2');
    delete env['OPENAI_API_KEY'];

    const result = await run('image.generate', '--model', 'openai-gpt-image-2', '--prompt', 'x');

    expect(result.status).toBe(0);
    expect(fake.seen[0]?.headers.authorization).toBe('Bearer sk-from-command-0000000009');
    expect(
      readFileSync(join(project, '.my-creative-studio', 'events.jsonl'), 'utf8'),
    ).not.toContain('sk-from-command-0000000009');
  });
});

describe('failed paid calls', SLOW, () => {
  it('releases a call whose key the provider refuses, and writes no part of the key', async () => {
    approvedRun('openai', 'openai-gpt-image-2');
    fake.behaviour.submitStatus = 401;

    const result = await run('image.generate', '--model', 'openai-gpt-image-2', '--prompt', 'x');

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr.trim().split('\n').at(-1) ?? '')).toEqual({
      error:
        'openai answered 401: {"error":{"message":"Incorrect API key provided: [redacted].","code":"invalid_api_key"}}',
      hint: 'the openai key was refused: check it (the key itself is never printed)',
    });
    expect(spendEvents().map((event) => event.type)).toEqual(['spend.reserve', 'spend.release']);
    const written = readFileSync(join(project, '.my-creative-studio', 'events.jsonl'), 'utf8');
    expect(written).not.toContain(KEYS.OPENAI_API_KEY.slice(0, 8));
    expect(written).not.toContain('****');
  });

  it('releases the reservation when the provider refuses the job', async () => {
    approvedRun('fal', 'fal-flux-schnell');
    fake.behaviour.submitStatus = 500;

    const result = await run('image.generate', '--model', 'fal-flux-schnell', '--prompt', 'x');

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr.trim().split('\n').at(-1) ?? '')).toMatchObject({
      error: 'fal answered 500: {"error":"provider error for the test"}',
    });
    expect(spendEvents().map((event) => event.type)).toEqual(['spend.reserve', 'spend.release']);
    expect(state().spend).toMatchObject({ settledUsd: 0, reservedUsd: 0 });
    expect(readAssets(project)).toEqual([]);
  });

  it('releases a failed Replicate prediction at $0, though it reports a run time', async () => {
    approvedRun('replicate', 'replicate-flux-schnell');
    fake.behaviour.replicateStatus = 'failed';

    const result = await run(
      'image.generate',
      '--model',
      'replicate-flux-schnell',
      '--prompt',
      'x',
    );

    // Replicate charges nothing for a failed run (its billing docs), whatever predict_time says.
    expect(result.status).toBe(1);
    expect(spendEvents().map((event) => event.type)).toEqual(['spend.reserve', 'spend.release']);
    expect(spendEvents().at(-1)).toMatchObject({
      data: {
        reason:
          'replicate prediction pred_1 failed: the fake prediction failed (replicate job pred_1)',
      },
    });
    expect(state().spend).toMatchObject({ settledUsd: 0, reservedUsd: 0 });
  });

  it('settles a canceled Replicate prediction of a model priced per image at its worst case', async () => {
    approvedRun('replicate', 'replicate-flux-schnell');
    fake.behaviour.replicateStatus = 'canceled';

    const result = await run(
      'image.generate',
      '--model',
      'replicate-flux-schnell',
      '--prompt',
      'x',
    );

    // A canceled run of a model not billed by run time "may still be charged": the bill is unknown.
    expect(result.status).toBe(1);
    expect(spendEvents().at(-1)).toMatchObject({
      type: 'spend.settle',
      data: {
        usd: 0.003,
        basis: 'reserved',
        reason: expect.stringContaining('replicate job pred_1'),
      },
    });
    expect(state().spend).toMatchObject({ settledUsd: 0.003, reservedUsd: 0 });
  });

  it('settles the worst case when the provider took the job and never finished it', async () => {
    approvedRun('fal', 'fal-flux-schnell');
    fake.behaviour.falStatus = 'HANG';
    env['MYCS_TEST_JOB_TIMEOUT_MS'] = '200';

    const result = await run('image.generate', '--model', 'fal-flux-schnell', '--prompt', 'x');

    expect(result.status).toBe(1);
    const settle = spendEvents().at(-1);
    expect(settle).toMatchObject({
      type: 'spend.settle',
      data: { usd: 0.006, basis: 'reserved', reason: expect.stringContaining('fal job req_1') },
    });
    expect(state().spend).toMatchObject({ settledUsd: 0.006, reservedUsd: 0 });
  });

  it('settles the worst case when the result of a taken job does not parse', async () => {
    approvedRun('fal', 'fal-flux-schnell');
    fake.behaviour.falResultBody = '{"images": [';

    const result = await run('image.generate', '--model', 'fal-flux-schnell', '--prompt', 'x');

    expect(result.status).toBe(1);
    expect(spendEvents().map((event) => event.type)).toEqual(['spend.reserve', 'spend.settle']);
    expect(spendEvents().at(-1)).toMatchObject({
      data: { usd: 0.006, basis: 'reserved', reason: expect.stringContaining('fal job req_1') },
    });
    expect(state().spend).toMatchObject({ settledUsd: 0.006, reservedUsd: 0 });
  });

  it('settles the worst case when the download of a made file hangs, on its own timeout', async () => {
    approvedRun('fal', 'fal-flux-schnell');
    fake.behaviour.hangFiles = true;
    env['MYCS_TEST_DOWNLOAD_MS'] = '100';
    env['MYCS_TEST_JOB_TIMEOUT_MS'] = '400';

    const result = await run('image.generate', '--model', 'fal-flux-schnell', '--prompt', 'x');

    expect(result.status).toBe(1);
    expect(spendEvents().map((event) => event.type)).toEqual(['spend.reserve', 'spend.settle']);
    expect(spendEvents().at(-1)).toMatchObject({
      data: { usd: 0.006, basis: 'reserved', reason: expect.stringContaining('fal job req_1') },
    });
  });

  it.each([
    ['fal', 'fal-flux-schnell', 502],
    ['replicate', 'replicate-flux-schnell', 429],
  ])(
    '%s: a status poll that fails twice (%s, %i) is tried again, and the call settles',
    async (provider, model, status) => {
      approvedRun(provider, model);
      fake.behaviour.pollFailures = 2;
      fake.behaviour.pollFailureStatus = status;

      const result = await run('image.generate', '--model', model, '--prompt', 'x');

      expect(result.status).toBe(0);
      expect(fake.behaviour.pollFailures).toBe(0);
      expect(result.json).toMatchObject({ spend: { basis: 'cost_model' } });
      expect(spendEvents().map((event) => event.type)).toEqual(['spend.reserve', 'spend.settle']);
    },
  );

  it('a killed call leaves no dangling reservation after the next run start', async () => {
    approvedRun('fal', 'fal-flux-schnell');
    fake.behaviour.falStatus = 'HANG';
    const child = spawn(
      process.execPath,
      [FAKE_TOOL_BUNDLE, 'run', 'image.generate', '--model', 'fal-flux-schnell', '--prompt', 'x'],
      {
        cwd: project,
        env: {
          ...process.env,
          ...env,
          MY_CREATIVE_STUDIO_HOME: home,
          MYCS_TEST_JOB_TIMEOUT_MS: '60000',
        },
      },
    );
    const ended = new Promise((resolve) => child.on('close', resolve));
    // Wait until the job polls, then kill the process the hard way.
    for (
      let i = 0;
      i < 500 && !fake.seen.some((request) => request.path.startsWith('/fal/status/'));
      i += 1
    ) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    child.kill('SIGKILL');
    await ended;
    expect(spendEvents().map((event) => event.type)).toEqual(['spend.reserve']);
    expect(state().spend.reservedUsd).toBe(0.006);

    const started = cli.ok(
      'run',
      'start',
      '--title',
      'Next',
      '--size',
      'standard',
      '--budget',
      '1',
      '--by',
      'user',
    );

    const reserve = spendEvents()[0] as KnownEvent & { data: { call: string } };
    expect(started).toEqual({ run: 'r2', settled_dangling: [reserve.data.call] });
    expect(fold(readEvents(project), 'r1').spend).toMatchObject({
      settledUsd: 0.006,
      reservedUsd: 0,
    });
    expect(spendEvents().at(-1)).toMatchObject({
      run: 'r1',
      by: 'studio',
      type: 'spend.settle',
      data: { usd: 0.006, basis: 'reserved' },
    });
  });
});

describe('steps taken while a paid call runs', SLOW, () => {
  // Waits until the running call polls fal, so it is past its reservation and the provider has the job.
  async function untilPolled(): Promise<void> {
    for (
      let i = 0;
      i < 500 && !fake.seen.some((request) => request.path.startsWith('/fal/status/'));
      i += 1
    ) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  it('keeps a paid output when a gate opened during the call; the agent slots it after the gate', async () => {
    approvedRun('fal', 'fal-flux-schnell');
    fake.behaviour.falStatus = 'HANG';
    const pending = run(
      'image.generate',
      '--model',
      'fal-flux-schnell',
      '--prompt',
      'x',
      '--slot',
      'frame-1',
    );
    await untilPolled();
    cli.ok('gate', 'open', 'storyboard', '--title', 'Approve the storyboard?');
    fake.behaviour.falStatus = 'COMPLETED';

    const result = await pending;

    expect(result.status).toBe(3);
    const [record] = readAssets(project);
    expect(record).toBeDefined();
    const kept = record?.id ?? '';
    expect(result.json).toEqual({
      refused: true,
      code: 'gate_open',
      message: expect.stringContaining(
        `The paid output of this call is kept: ${kept} at ${record?.path}, recorded with no slot; once the gate passes, put it in its slot: mycs asset slot ${kept} frame-1 --run r1.`,
      ),
    });
    expect(readFileSync(join(project, record?.path ?? '')).length).toBeGreaterThan(0);
    expect(state().slots['frame-1']).toBeUndefined();
    expect(state().spend).toMatchObject({ settledUsd: 0.006, reservedUsd: 0 });
    expect(cli.json('asset', 'slot', kept, 'frame-1').json).toMatchObject({ code: 'gate_open' });

    cli.ok('gate', 'resolve', 'storyboard', 'approve', '--by', 'user');
    expect(cli.ok('asset', 'slot', kept, 'frame-1')).toMatchObject({
      asset: kept,
      slot: 'frame-1',
    });

    expect(state().slots['frame-1']).toEqual([kept]);
    expect(cli.text('asset', 'slot', kept, 'frame-2').status).toBe(1);
  });

  it('refuses to settle or release the call of a running paid tool, and hides it from the hint', async () => {
    approvedRun('fal', 'fal-flux-schnell');
    fake.behaviour.falStatus = 'HANG';
    const pending = run('image.generate', '--model', 'fal-flux-schnell', '--prompt', 'x');
    await untilPolled();
    const call = (spendEvents()[0] as KnownEvent & { data: { call: string } }).data.call;

    const release = cli.json('spend', 'release', call);
    const settle = cli.json('spend', 'settle', call, '--usd', '0');
    const typo = cli.text('spend', 'release', 'sp_typo');
    fake.behaviour.falStatus = 'COMPLETED';
    const result = await pending;

    expect(release.status).toBe(3);
    expect(release.json).toEqual({
      refused: true,
      code: 'call_owned',
      message: expect.stringContaining(`Call ${call} belongs to a paid tool run`),
    });
    expect(settle.status).toBe(3);
    expect(typo.status).toBe(1);
    expect(typo.stderr).not.toContain(call);
    expect(result.status).toBe(0);
    expect(spendEvents().map((event) => event.type)).toEqual(['spend.reserve', 'spend.settle']);
  });
});

describe('what the agent sees of paid models', SLOW, () => {
  it('shows a paid tool only with the models of providers that have a key', () => {
    env = { MYCS_TEST_PROVIDER_URL: fake.url, OPENAI_API_KEY: KEYS.OPENAI_API_KEY };
    cli.ok('init');

    const tools = cli.ok('tools', '--json')['tools'] as { id: string; models?: string[] }[];
    const models = cli.ok('models', '--json');

    expect(tools.find((tool) => tool.id === 'image.generate')?.models).toEqual([
      'openai-gpt-image-2',
    ]);
    expect(tools.some((tool) => tool.id === 'video.generate')).toBe(false);
    expect(tools.some((tool) => tool.id === 'speech.generate')).toBe(false);
    expect((models['models'] as { id: string }[]).map((model) => model.id)).toEqual([
      'openai-gpt-image-2',
    ]);
    expect(models['hidden']).toEqual([
      { provider: 'fal', key: 'FAL_KEY' },
      { provider: 'replicate', key: 'REPLICATE_API_TOKEN' },
      { provider: 'elevenlabs', key: 'ELEVENLABS_API_KEY' },
      { provider: 'google', key: 'GEMINI_API_KEY' },
    ]);
  });

  it('shows no paid tool when no provider has a key', () => {
    env = {};
    cli.ok('init');

    const tools = cli.ok('tools', '--json')['tools'] as { id: string }[];

    expect(tools.map((tool) => tool.id).filter((id) => id.endsWith('.generate'))).toEqual([]);
  });
});
