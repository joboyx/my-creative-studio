import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { type AssetRecord, derivedRights, pairTools } from '../../src/core/index.js';
import { TOOL_QUOTES, TOOL_RUNS } from '../../src/tools/index.js';
import { readToolEntries } from '../../scripts/cli-bundle.mjs';

const toolsDir = fileURLToPath(new URL('../../data/tools', import.meta.url));

function parent(rights: Partial<AssetRecord['rights']>): AssetRecord {
  return {
    v: 1,
    id: 'as_parent',
    path: 'assets/source/as_parent.mp4',
    type: 'video',
    hash: `sha256:${'0'.repeat(64)}`,
    parents: [],
    made: { tool: 'asset.add', deterministic: false },
    cost_usd: 0,
    rights: { source: null, licence: 'public-domain', ai_made: false, people: [], ...rights },
  };
}

describe('the shipped tool registry', () => {
  it('has a valid entry for each implementation and an implementation for each entry', () => {
    expect(() => pairTools(readToolEntries([toolsDir]), TOOL_RUNS, TOOL_QUOTES)).not.toThrow();
  });

  it('marks every paid tool and the upscaler generative, and no other tool', () => {
    const entries = readToolEntries([toolsDir]) as { id: string; generative?: boolean }[];
    const generative = entries
      .filter((entry) => entry.generative === true)
      .map((entry) => entry.id)
      .sort();
    expect(generative).toEqual([
      'avatar.generate',
      'image.edit',
      'image.generate',
      'image.upscale',
      'music.generate',
      'sfx.generate',
      'speech.design',
      'speech.dub',
      'speech.generate',
      'video.generate',
      'video.lipsync',
    ]);
    expect(Object.keys(TOOL_QUOTES).every((id) => generative.includes(id))).toBe(true);
  });

  it('refuses a paid entry with no quote step', () => {
    expect(() => pairTools(readToolEntries([toolsDir]), TOOL_RUNS)).toThrow(
      'tool avatar.generate: a paid tool needs a quote step, and only a paid tool has one',
    );
  });
});

describe('pairTools', () => {
  const entry = {
    id: 'video.cut',
    capability: 'video.edit',
    description: 'Cuts a clip.',
    doing: 'Cutting the clip',
    inputs: {},
    output: 'video',
    deterministic: true,
    checks: [],
    cost_usd: 0,
    requires: ['ffmpeg'],
    example: 'mycs run video.cut',
  };
  const run = async () => ({ file: 'out.mp4', checks: [] });

  it('fails on an entry with no implementation and an implementation with no entry', () => {
    expect(() => pairTools([entry], {})).toThrow('tool video.cut has no implementation');
    expect(() => pairTools([], { 'video.cut': run })).toThrow(
      'tools with no registry entry: video.cut',
    );
  });

  it('fails on an entry that does not match the registry schema', () => {
    expect(() => pairTools([{ ...entry, id: 'cut' }], { cut: run })).toThrow(
      'invalid tool entry cut',
    );
  });
});

describe('derivedRights', () => {
  it('keeps the shared source and joins different licences', () => {
    const film = parent({ source: 'https://example.org/film', people: ['Narrator'] });
    const music = parent({ source: 'https://example.org/music', licence: 'CC-BY-4.0' });

    expect(derivedRights([film, film])).toEqual({
      source: 'https://example.org/film',
      licence: 'public-domain',
      ai_made: false,
      people: ['Narrator'],
    });
    expect(derivedRights([film, music])).toEqual({
      source: null,
      licence: 'public-domain AND CC-BY-4.0',
      ai_made: false,
      people: ['Narrator'],
    });
  });

  it('says unknown for a file made from no asset, and AI-made when a parent is', () => {
    expect(derivedRights([]).licence).toBe('unknown');
    expect(derivedRights([parent({}), parent({ ai_made: true })]).ai_made).toBe(true);
  });

  it('marks a generated file AI-made whatever its parents, and keeps their licence', () => {
    expect(derivedRights([], true)).toEqual({
      source: null,
      licence: 'unknown',
      ai_made: true,
      people: [],
    });
    expect(derivedRights([parent({ source: 'https://example.org/photo' })], true)).toEqual({
      source: 'https://example.org/photo',
      licence: 'public-domain',
      ai_made: true,
      people: [],
    });
  });
});
