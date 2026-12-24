import type { AssetRecord, VersionEntry } from '../../../src/core/pure.js';
import { SNAPSHOT_MODE } from '../data/mode.js';

/**
 * What a motion preview version declares: the composition's size, frame rate and length, from
 * the record that `motion.preview` wrote.
 */
export interface MotionMeta {
  /**
   * The frame width in pixels.
   */
  width: number;
  /**
   * The frame height in pixels.
   */
  height: number;
  /**
   * Frames per second.
   */
  fps: number;
  /**
   * The length in seconds.
   */
  durationS: number;
}

/**
 * True for a motion preview asset (made by `motion.preview`). A snapshot without internals keeps
 * the tool but drops the settings, so this does not need them.
 */
export function isMotionPreview(record: AssetRecord | undefined): boolean {
  return record?.made.tool === 'motion.preview';
}

/**
 * The composition of a motion preview asset (made by `motion.preview`), or null for any other
 * asset, or a record whose settings lack a size, a frame rate or a length.
 */
export function motionMeta(record: AssetRecord | undefined): MotionMeta | null {
  if (record === undefined || !isMotionPreview(record)) return null;
  const settings = record.made.settings ?? {};
  const [width, height, fps, frames] = ['width', 'height', 'fps', 'duration_in_frames'].map(
    (key) => settings[key],
  );
  const numbers = [width, height, fps, frames];
  if (!numbers.every((value) => typeof value === 'number' && value > 0)) return null;
  return {
    width: width as number,
    height: height as number,
    fps: fps as number,
    durationS: (frames as number) / (fps as number),
  };
}

/**
 * The video that stands in for a motion preview where the live player cannot run (a static
 * snapshot): the first later version of the deliverable that is a video. Null when the preview
 * has no render after it yet.
 */
export function renderAfter(
  versions: readonly Pick<VersionEntry, 'version' | 'asset'>[],
  version: number,
  assets: readonly AssetRecord[],
): { entry: Pick<VersionEntry, 'version' | 'asset'>; record: AssetRecord } | null {
  for (const entry of versions) {
    if (entry.version <= version) continue;
    const record = assets.find((asset) => asset.id === entry.asset);
    if (record?.type === 'video') return { entry, record };
  }
  return null;
}

/**
 * The part of a media element that the review room's player drives: a `<video>`, or the live
 * motion preview, which answers the same calls over postMessage.
 */
export interface MediaLike {
  /**
   * The playhead in seconds; setting it seeks.
   */
  currentTime: number;
  /**
   * 1 or more once the length is known (as `HTMLMediaElement.readyState`).
   */
  readonly readyState: number;
  /**
   * Starts playback.
   */
  play: () => Promise<void> | void;
  /**
   * Pauses playback.
   */
  pause: () => void;
}

/**
 * What the player shows for an asset: the asset itself, or on a static snapshot the render that
 * follows a motion preview (the snapshot has no server to run the live preview).
 */
export function shownMedia(
  record: AssetRecord | undefined,
  version: number,
  versions: readonly Pick<VersionEntry, 'version' | 'asset'>[],
  assets: readonly AssetRecord[],
): { record: AssetRecord | undefined; renderedIn?: number; notRendered?: boolean } {
  if (!isMotionPreview(record) || !SNAPSHOT_MODE) return { record };
  const render = renderAfter(versions, version, assets);
  return render === null
    ? { record: undefined, notRendered: true }
    : { record: render.record, renderedIn: render.entry.version };
}
