import type { AssetRecord } from '../../../src/core/pure.js';

/**
 * One clip of an assembled version on its timeline, as `video.assemble` records it in the
 * version's settings (`timeline`).
 */
export interface EditSegment {
  /**
   * Where the clip starts on the version's timeline, in seconds.
   */
  start: number;
  /**
   * Where the clip ends, in seconds.
   */
  end: number;
  /**
   * What the clip shows: a title card, a stretch of a video, or a still.
   */
  kind: 'title' | 'video' | 'image';
  /**
   * The title, the clip's label, or its source asset and in and out.
   */
  label: string;
  /**
   * How the clip joins the one before it.
   */
  transition: 'cut' | 'crossfade' | 'dip';
}

const KINDS = new Set(['title', 'video', 'image']);
const TRANSITIONS = new Set(['cut', 'crossfade', 'dip']);

function isSegment(value: unknown): value is EditSegment {
  if (typeof value !== 'object' || value === null) return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item['start'] === 'number' &&
    typeof item['end'] === 'number' &&
    item['end'] > item['start'] &&
    typeof item['label'] === 'string' &&
    KINDS.has(item['kind'] as string) &&
    TRANSITIONS.has(item['transition'] as string)
  );
}

/**
 * The edit track of a version made by `video.assemble`: its clips in order. Null for any other
 * asset, and for a record with no readable timeline (a snapshot without internals drops the
 * settings).
 */
export function editSegments(record: AssetRecord | undefined): EditSegment[] | null {
  if (record?.made.tool !== 'video.assemble') return null;
  const timeline = record.made.settings?.['timeline'];
  if (!Array.isArray(timeline) || timeline.length === 0 || !timeline.every(isSegment)) return null;
  return timeline;
}
