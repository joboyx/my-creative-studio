import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type ModelEntry,
  SettingsError,
  estimateCost,
  findModel,
  loadModels,
  modelEntryProblems,
  modelFacts,
  promiseCapability,
  usdText,
} from '../../src/core/index.js';
import shipped from '../../data/models.json' with { type: 'json' };
import { makeTempDir, removeTempDir } from '../temp-dir.js';

let home: string;
beforeEach(() => {
  home = makeTempDir('mycs-models-');
});
afterEach(() => removeTempDir(home));

function model(id: string): ModelEntry {
  const entry = loadModels(home).find((candidate) => candidate.id === id);
  if (entry === undefined) throw new Error(`no model ${id}`);
  return entry;
}

describe('the shipped model list', () => {
  it('loads, and every entry has a source URL, a checked date and a usable cost model', () => {
    const models = loadModels(home);

    expect(models.map((entry) => entry.id)).toEqual(shipped.models.map((entry) => entry.id));
    for (const entry of models) {
      expect(modelEntryProblems(entry), entry.id).toEqual([]);
      expect(entry.cost.source, entry.id).toMatch(/^https:\/\//);
      expect(entry.checked, entry.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('has an image, a text-to-video, an image-to-video and a speech model', () => {
    const models = loadModels(home);
    const video = models.filter((entry) => entry.capability === 'video.generate');

    expect(models.some((entry) => entry.capability === 'image.generate')).toBe(true);
    expect(models.some((entry) => entry.capability === 'speech.generate')).toBe(true);
    expect(video.some((entry) => entry.inputs.image?.required === true)).toBe(true);
    expect(video.some((entry) => entry.inputs.image === undefined)).toBe(true);
  });
});

describe('estimateCost', () => {
  it('prices an image from a table by quality and size, plus the prompt tokens at one per byte and a margin per request', () => {
    const entry = model('openai-gpt-image-2');

    // The table price, plus the 200 tokens of the margin at $5 per 1M.
    expect(estimateCost(entry, { quality: 'low', size: '1024x1024' })).toBe(0.007);
    expect(estimateCost(entry, { quality: 'high', size: '1536x1024' })).toBe(0.166);
    // 16000 characters of 2 UTF-8 bytes each: 32000 tokens at most, plus the margin.
    expect(
      estimateCost(entry, { quality: 'low', size: '1024x1024', prompt: 'é'.repeat(16000) }),
    ).toBe(0.167);
  });

  it('reserves at least what a call settles when the API adds its own tokens to the prompt', () => {
    const entry = model('openai-gpt-image-2');
    const settings = { quality: 'low', size: '1024x1024', prompt: 'a red shoe' };

    const reserved = estimateCost(entry, settings);
    // The 10-byte prompt plus 190 tokens the API added, and the 200 output tokens of the table.
    const settled = estimateCost(entry, settings, {
      tokens: { text_input: 200, image_input: 0, image_output: 200 },
    });

    expect(reserved).toBe(0.00705);
    expect(settled).toBe(0.007);
    expect(settled).toBeLessThanOrEqual(reserved);
  });

  it('prices an OpenAI image from the tokens its answer reports', () => {
    const entry = model('openai-gpt-image-2');

    expect(
      estimateCost(
        entry,
        { quality: 'low', size: '1024x1024', prompt: 'x' },
        { tokens: { text_input: 40, image_input: 500, image_output: 272 } },
      ),
    ).toBe(0.01236);
  });

  it('prices megapixels rounded up to a whole megapixel', () => {
    const entry = model('fal-flux-schnell');

    // 1024 x 1024 is 1.05 megapixels: billed as 2.
    expect(estimateCost(entry, { size: 'square_hd' })).toBe(0.006);
    expect(estimateCost(entry, { size: 'square' })).toBe(0.003);
  });

  it('prices seconds: the asked length, the worst case with the overrun, the measured length', () => {
    const entry = model('fal-minimax-h3-max-turbo');
    const settings = { seconds: 5, resolution: '480P' };

    expect(estimateCost(entry, settings)).toBe(0.125);
    expect(estimateCost(entry, settings, { worstCase: true })).toBe(0.1425);
    expect(estimateCost(entry, settings, { measuredSeconds: 5.4 })).toBe(0.135);
  });

  it('prices seconds by resolution, with one second of overrun in the worst case', () => {
    const entry = model('replicate-seedance-1-lite');

    expect(estimateCost(entry, { seconds: 5, resolution: '480p' }, { worstCase: true })).toBe(
      0.108,
    );
    expect(
      estimateCost(entry, { seconds: 5, resolution: '480p' }, { measuredSeconds: 5.042 }),
    ).toBe(0.090756);
  });

  it('prices a model with a fixed length from that length', () => {
    const entry = model('replicate-wan-2.1-i2v-480p');

    expect(estimateCost(entry, {})).toBe(0.455625);
    expect(estimateCost(entry, {}, { worstCase: true })).toBe(0.545625);
  });

  it('reserves one second of overrun for the fal image to video model', () => {
    const entry = model('fal-wan-3.0-i2v');

    expect(estimateCost(entry, { seconds: 5, resolution: '720p' }, { worstCase: true })).toBe(0.6);
  });

  it('prices every started block of characters as a full block when the page gives no rounding', () => {
    const entry = model('fal-kokoro-american-english');

    expect(estimateCost(entry, { text: 'a'.repeat(1) })).toBe(0.02);
    expect(estimateCost(entry, { text: 'a'.repeat(1000) })).toBe(0.02);
    expect(estimateCost(entry, { text: 'a'.repeat(1001) })).toBe(0.04);
  });

  it('prices characters per thousand, counting code points', () => {
    const entry = model('elevenlabs-flash-v2.5');

    expect(estimateCost(entry, { text: 'a'.repeat(2500) })).toBe(0.1);
    expect(estimateCost(entry, { text: 'Trail 🥾' })).toBe(0.00028);
  });
});

describe('usdText', () => {
  it('shows whole cents with two decimals and keeps the precision of a sub-cent price', () => {
    expect([0, 4.8, 12, 0.006, 0.00084, 0.545625, 0.1425].map(usdText)).toEqual([
      '$0.00',
      '$4.80',
      '$12.00',
      '$0.006',
      '$0.00084',
      '$0.5456',
      '$0.1425',
    ]);
  });
});

describe('model drop-ins', () => {
  function dropIn(name: string, value: unknown): string {
    mkdirSync(join(home, 'models'), { recursive: true });
    const file = join(home, 'models', `${name}.json`);
    writeFileSync(file, JSON.stringify(value));
    return file;
  }

  const base = shipped.models.find((entry) => entry.id === 'replicate-flux-schnell')!;

  it('replaces a shipped model with the same id and adds a new one', () => {
    dropIn('replicate-flux-schnell', { ...base, cost: { ...base.cost, usd: 0.004 } });
    dropIn('replicate-flux-dev', {
      ...base,
      id: 'replicate-flux-dev',
      model: 'black-forest-labs/flux-dev',
      cost: { ...base.cost, usd: 0.025 },
    });

    expect(estimateCost(model('replicate-flux-schnell'), {})).toBe(0.004);
    expect(model('replicate-flux-dev').model).toBe('black-forest-labs/flux-dev');
  });

  it('gives the craft staleness the same ids and checked days as the full model list', () => {
    dropIn('replicate-flux-schnell', { ...base, checked: '2027-01-15' });
    dropIn('replicate-flux-dev', { ...base, id: 'replicate-flux-dev', checked: '2027-01-16' });

    const facts = modelFacts(home);

    expect(facts).toEqual(loadModels(home).map(({ id, checked }) => ({ id, checked })));
    expect(facts).toContainEqual({ id: 'replicate-flux-schnell', checked: '2027-01-15' });
    expect(facts).toContainEqual({ id: 'replicate-flux-dev', checked: '2027-01-16' });
  });

  it('refuses a drop-in whose id is not its file name, naming the file', () => {
    const file = dropIn('wrong-name', base);

    expect(() => loadModels(home)).toThrow(SettingsError);
    expect(() => loadModels(home)).toThrow(
      `${file}: the id "replicate-flux-schnell" must be the file name "wrong-name"`,
    );
  });

  it('refuses a drop-in whose price table misses a combination', () => {
    const openai = shipped.models.find((entry) => entry.id === 'openai-gpt-image-2')!;
    const file = dropIn('openai-gpt-image-2', {
      ...openai,
      cost: { ...openai.cost, usd: { 'low 1024x1024': 0.006 } },
    });

    expect(() => loadModels(home)).toThrow(`${file}: no price for "low 1024x1536"`);
  });
});

describe('findModel and promiseCapability', () => {
  it('finds a model by list id or by provider model id, and gives the promise capability', () => {
    const models = loadModels(home);

    expect(findModel(models, 'Replicate', 'wavespeedai/wan-2.1-i2v-480p')?.id).toBe(
      'replicate-wan-2.1-i2v-480p',
    );
    expect(promiseCapability(models, { provider: 'openai', model: 'openai-gpt-image-2' })).toBe(
      'image.generate',
    );
    expect(promiseCapability(models, { provider: 'example', model: 'video-1' })).toBeNull();
    expect(promiseCapability(models, null)).toBeNull();
  });
});
