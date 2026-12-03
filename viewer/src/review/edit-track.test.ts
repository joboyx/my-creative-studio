import { describe, expect, it } from 'vitest';
import type { AssetRecord } from '../../../src/core/pure.js';
import { editSegments } from './edit-track.js';

function record(tool: string, settings?: Record<string, unknown>): AssetRecord {
  return {
    v: 1,
    id: 'as_v1',
    path: 'renders/cut/v1.mp4',
    type: 'video',
    hash: `sha256:${'0'.repeat(64)}`,
    parents: [],
    made: { tool, deterministic: false, ...(settings === undefined ? {} : { settings }) },
    cost_usd: 0,
    rights: { source: null, licence: 'own', ai_made: false, people: [] },
  };
}

const timeline = [
  { start: 0, end: 3, kind: 'title', label: 'Field notes', transition: 'cut' },
  { start: 2, end: 8, kind: 'video', label: 'as_x 10–16 s', transition: 'crossfade' },
];

describe('editSegments', () => {
  it('reads the clips an assembled version recorded', () => {
    expect(editSegments(record('video.assemble', { timeline }))).toEqual(timeline);
  });

  it('is null for another tool, a snapshot without settings, and a timeline it cannot read', () => {
    expect(editSegments(record('video.cut', { timeline }))).toBeNull();
    expect(editSegments(record('video.assemble'))).toBeNull();
    expect(
      editSegments(record('video.assemble', { timeline: [{ ...timeline[0], kind: 'audio' }] })),
    ).toBeNull();
    expect(editSegments(undefined)).toBeNull();
  });
});
