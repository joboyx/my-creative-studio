import { describe, expect, it } from 'vitest';
import type { AssetRecord, VersionEntry } from '../../../src/core/pure.js';
import { isMotionPreview, motionMeta, renderAfter } from './motion.js';

function record(id: string, type: AssetRecord['type'], made: AssetRecord['made']): AssetRecord {
  return {
    v: 1,
    id,
    path: `assets/x/${id}`,
    type,
    hash: `sha256:${'0'.repeat(64)}`,
    parents: [],
    made,
    cost_usd: 0,
    rights: { source: null, licence: 'own', ai_made: false, people: [] },
  };
}

const preview = record('as_p1', 'other', {
  tool: 'motion.preview',
  deterministic: true,
  settings: { width: 1080, height: 1920, fps: 30, duration_in_frames: 90 },
});

describe('motionMeta', () => {
  it('reads the size, frame rate and length of a motion preview', () => {
    expect(motionMeta(preview)).toEqual({ width: 1080, height: 1920, fps: 30, durationS: 3 });
  });

  it('is null for another tool, and for a preview whose settings lack a number', () => {
    const cut = record('as_c1', 'video', { tool: 'video.cut', deterministic: true });
    const broken = record('as_p2', 'other', {
      tool: 'motion.preview',
      deterministic: true,
      settings: { width: 1080, height: 1920, fps: 0, duration_in_frames: 90 },
    });
    expect(motionMeta(cut)).toBeNull();
    expect(motionMeta(broken)).toBeNull();
    expect(motionMeta(undefined)).toBeNull();
  });
});

describe('isMotionPreview', () => {
  it('knows a preview in a snapshot without internals, whose settings are left out', () => {
    const stripped = record('as_p4', 'other', { tool: 'motion.preview', deterministic: true });
    expect(isMotionPreview(stripped)).toBe(true);
    expect(motionMeta(stripped)).toBeNull();
    expect(
      isMotionPreview(record('as_c2', 'video', { tool: 'video.cut', deterministic: true })),
    ).toBe(false);
  });
});

describe('renderAfter', () => {
  const render = record('as_r2', 'video', { tool: 'motion.render', deterministic: true });
  const second = record('as_p3', 'other', preview.made);
  const versions = (...ids: string[]): VersionEntry[] =>
    ids.map((asset, index) => ({ version: index + 1, asset, at: '2026-01-01T00:00:00Z' }));

  it('finds the first later video version, past later previews', () => {
    const found = renderAfter(versions('as_p1', 'as_p3', 'as_r2'), 1, [preview, second, render]);
    expect(found?.entry.version).toBe(3);
    expect(found?.record.id).toBe('as_r2');
  });

  it('is null while no render follows the preview', () => {
    expect(renderAfter(versions('as_r2', 'as_p1'), 2, [preview, render])).toBeNull();
  });
});
