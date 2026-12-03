/**
 * The timeline that `mycs export` writes as OpenTimelineIO and FCPXML.
 *
 * The CLI builds it from an edit list (`video.assemble`), from one version, or from the picked
 * clips and versions of a run, with the facts of each media file already read. The writers in
 * `otio.ts` and `fcpxml.ts` read only this model, so both formats show the same edit. Every time
 * is placed on whole frames of the timeline rate here, once, so the two files agree to the frame.
 *
 * This module has no Node import.
 *
 * @module
 */

/**
 * One media file the timeline points at.
 */
export interface ExportMedia {
  /**
   * The key the clips use: the asset id, or `title-<n>` for a drawn title card.
   */
  key: string;
  /**
   * The name an editor shows.
   */
  name: string;
  /**
   * The reference as written in the files: a path relative to the export folder (`media/…`), or
   * a `file://` URL.
   */
  url: string;
  /**
   * What the file holds.
   */
  kind: 'video' | 'image' | 'audio';
  /**
   * The length in seconds, or null for a still.
   */
  duration_s: number | null;
  /**
   * The picture size in pixels, or null for audio.
   */
  width: number | null;
  /**
   * The picture height in pixels, or null for audio.
   */
  height: number | null;
  /**
   * The frame rate of a video, or null for a still or audio.
   */
  fps: number | null;
  /**
   * True when the file has a sound stream.
   */
  audio: boolean;
}

/**
 * A transition into a clip: `cut`, `crossfade` or `dip` (through black), over `duration`
 * seconds. The two clips overlap by `duration`.
 */
export interface ExportTransition {
  /**
   * The kind of transition.
   */
  type: 'cut' | 'crossfade' | 'dip';
  /**
   * The overlap in seconds; 0 for a cut.
   */
  duration: number;
}

/**
 * One clip of the main track, in play order.
 */
export interface ExportClip {
  /**
   * The key of its media.
   */
  media: string;
  /**
   * The name an editor shows.
   */
  name: string;
  /**
   * A stretch of a video, a still image, or a title card drawn as a still.
   */
  kind: 'video' | 'image' | 'title';
  /**
   * Where the stretch starts in its media, in seconds (0 for a still).
   */
  in_s: number;
  /**
   * The length of the clip in seconds, with the overlaps of its transitions.
   */
  length_s: number;
  /**
   * The transition into the clip (a cut for the first clip).
   */
  transition: ExportTransition;
  /**
   * The gain of its own sound in dB.
   */
  level_db: number;
  /**
   * The text and colours of a title card.
   */
  title?: { title: string; subtitle?: string; background: string; color: string };
}

/**
 * An image over the picture from `start_s` to `end_s` of the timeline.
 */
export interface ExportOverlay {
  /**
   * The key of its media.
   */
  media: string;
  /**
   * The start on the timeline in seconds.
   */
  start_s: number;
  /**
   * The end on the timeline in seconds.
   */
  end_s: number;
  /**
   * The fade in and out in seconds.
   */
  fade_s: number;
  /**
   * The place in the frame in pixels, when the edit list gave one.
   */
  box?: { x: number; y: number; width: number };
}

/**
 * One sound track under the clips: a stretch of an audio or video file placed on the timeline.
 */
export interface ExportTrack {
  /**
   * The key of its media.
   */
  media: string;
  /**
   * The name an editor shows.
   */
  name: string;
  /**
   * The start on the timeline in seconds.
   */
  start_s: number;
  /**
   * Where the stretch starts in its media, in seconds.
   */
  in_s: number;
  /**
   * The length in seconds, or null to play to the end of the media.
   */
  length_s: number | null;
  /**
   * The gain in dB.
   */
  level_db: number;
  /**
   * The fade in, in seconds.
   */
  fade_in_s: number;
  /**
   * The fade out, in seconds.
   */
  fade_out_s: number;
}

/**
 * A marker on the timeline: a review note and the answers to it.
 */
export interface ExportMarker {
  /**
   * The time on the timeline in seconds.
   */
  at_s: number;
  /**
   * The length in seconds (0 for a point).
   */
  length_s: number;
  /**
   * The note text.
   */
  name: string;
  /**
   * The answers to the note, one per line.
   */
  comment: string;
  /**
   * True when an answer names the version that resolves the note.
   */
  done: boolean;
  /**
   * The note id.
   */
  note: string;
}

/**
 * One caption cue on the timeline.
 */
export interface ExportCaption {
  /**
   * The start on the timeline in seconds.
   */
  start_s: number;
  /**
   * The end on the timeline in seconds.
   */
  end_s: number;
  /**
   * The text, one or more lines.
   */
  text: string;
}

/**
 * A timeline to export.
 */
export interface ExportTimeline {
  /**
   * The name of the timeline (the project name in an editor).
   */
  name: string;
  /**
   * The frame rate of the timeline.
   */
  fps: number;
  /**
   * The frame width in pixels.
   */
  width: number;
  /**
   * The frame height in pixels.
   */
  height: number;
  /**
   * How a picture of another size fills the frame: `cover` crops, `contain` fits it inside.
   */
  fit: 'cover' | 'contain';
  /**
   * The media files, in the order they are first used.
   */
  media: ExportMedia[];
  /**
   * The clips of the main track, in play order.
   */
  clips: ExportClip[];
  /**
   * The images over the picture.
   */
  overlays: ExportOverlay[];
  /**
   * The sound tracks under the clips.
   */
  tracks: ExportTrack[];
  /**
   * The review notes as markers.
   */
  markers: ExportMarker[];
  /**
   * The caption cues.
   */
  captions: ExportCaption[];
}

/**
 * Turns seconds into whole frames at `fps`.
 */
export function framesOf(seconds: number, fps: number): number {
  return Math.round(seconds * fps + 1e-9);
}

/**
 * One clip of the main track placed on whole frames. The clip's full stretch runs from `startF`
 * for `lengthF` frames; an editor shows it from one edit point to the next (`editF` for
 * `visibleF` frames), and a transition centred on the edit point plays its overlap.
 */
export interface PlacedClip {
  /**
   * The clip.
   */
  clip: ExportClip;
  /**
   * Its media.
   */
  media: ExportMedia;
  /**
   * Where its full stretch starts on the timeline.
   */
  startF: number;
  /**
   * The length of its full stretch.
   */
  lengthF: number;
  /**
   * The edit point where an editor starts showing it.
   */
  editF: number;
  /**
   * How long an editor shows it, from its edit point to the next one.
   */
  visibleF: number;
  /**
   * The frame of its media at its edit point.
   */
  sourceF: number;
  /**
   * The length of the transition into it (0 for a cut).
   */
  transitionF: number;
  /**
   * The part of that transition before the edit point (in the clip before); the rest is after.
   */
  beforeF: number;
}

/**
 * A sound track placed on whole frames.
 */
export interface PlacedTrack {
  /**
   * The track.
   */
  track: ExportTrack;
  /**
   * Its media.
   */
  media: ExportMedia;
  /**
   * Where it starts on the timeline.
   */
  startF: number;
  /**
   * Where it starts in its media.
   */
  sourceF: number;
  /**
   * How long it plays: to its end, to the end of its media, or to the end of the timeline.
   */
  lengthF: number;
}

/**
 * An overlay placed on whole frames, with the lane it takes above the picture (1 for the first;
 * an overlay that overlaps an earlier one goes one lane up).
 */
export interface PlacedOverlay {
  /**
   * The overlay.
   */
  overlay: ExportOverlay;
  /**
   * Its media.
   */
  media: ExportMedia;
  /**
   * Where it starts on the timeline.
   */
  startF: number;
  /**
   * How long it shows.
   */
  lengthF: number;
  /**
   * The lane above the picture, from 1.
   */
  lane: number;
}

/**
 * A marker or caption placed on whole frames.
 */
export interface PlacedSpan<T> {
  /**
   * The marker or caption.
   */
  item: T;
  /**
   * Where it starts on the timeline.
   */
  startF: number;
  /**
   * How long it lasts (at least 1 frame for a marker).
   */
  lengthF: number;
}

/**
 * A timeline with everything on whole frames.
 */
export interface PlacedTimeline {
  /**
   * The timeline.
   */
  timeline: ExportTimeline;
  /**
   * The clips of the main track.
   */
  clips: PlacedClip[];
  /**
   * The sound tracks that play at least one frame.
   */
  tracks: PlacedTrack[];
  /**
   * The overlays that show at least one frame.
   */
  overlays: PlacedOverlay[];
  /**
   * The markers.
   */
  markers: PlacedSpan<ExportMarker>[];
  /**
   * The captions that show at least one frame.
   */
  captions: PlacedSpan<ExportCaption>[];
  /**
   * The length of the timeline.
   */
  totalF: number;
}

function mediaOf(timeline: ExportTimeline, key: string): ExportMedia {
  const media = timeline.media.find((item) => item.key === key);
  if (media === undefined)
    throw new Error(`the timeline names media ${key}, which it does not list`);
  return media;
}

/**
 * Places a timeline on whole frames. Each clip starts where the one before ends, less the
 * overlap of its transition; the edit point sits in the overlap (its first half in the clip
 * before), so a transition plays only frames both clips have. Throws when a clip is too short to
 * show a frame between its transitions.
 */
export function placeTimeline(timeline: ExportTimeline): PlacedTimeline {
  const { fps } = timeline;
  const clips: PlacedClip[] = [];
  timeline.clips.forEach((clip, index) => {
    const before = clips[index - 1];
    const lengthF = framesOf(clip.length_s, fps);
    const transitionF =
      before === undefined || clip.transition.type === 'cut'
        ? 0
        : framesOf(clip.transition.duration, fps);
    const startF = before === undefined ? 0 : before.startF + before.lengthF - transitionF;
    const beforeF = Math.floor(transitionF / 2);
    const editF = startF + beforeF;
    clips.push({
      clip,
      media: mediaOf(timeline, clip.media),
      startF,
      lengthF,
      editF,
      visibleF: 0,
      sourceF: framesOf(clip.in_s, fps) + beforeF,
      transitionF,
      beforeF,
    });
  });
  clips.forEach((placed, index) => {
    const end = clips[index + 1]?.editF ?? placed.startF + placed.lengthF;
    placed.visibleF = end - placed.editF;
    if (placed.visibleF <= 0) {
      throw new Error(`clip ${index + 1} is too short to show a frame between its transitions`);
    }
  });
  const last = clips.at(-1);
  const totalF = last === undefined ? 0 : last.editF + last.visibleF;

  const tracks = timeline.tracks.flatMap((track): PlacedTrack[] => {
    const media = mediaOf(timeline, track.media);
    const startF = framesOf(track.start_s, fps);
    const sourceF = framesOf(track.in_s, fps);
    const own =
      track.length_s !== null
        ? framesOf(track.length_s, fps)
        : media.duration_s === null
          ? Number.POSITIVE_INFINITY
          : framesOf(media.duration_s, fps) - sourceF;
    const lengthF = Math.min(own, totalF - startF);
    return lengthF > 0 ? [{ track, media, startF, sourceF, lengthF }] : [];
  });

  const overlays: PlacedOverlay[] = [];
  for (const overlay of timeline.overlays) {
    const startF = framesOf(overlay.start_s, fps);
    const lengthF = Math.min(framesOf(overlay.end_s, fps), totalF) - startF;
    if (lengthF <= 0) continue;
    const busy = overlays.filter(
      (other) => other.startF < startF + lengthF && startF < other.startF + other.lengthF,
    );
    let lane = 1;
    while (busy.some((other) => other.lane === lane)) lane += 1;
    overlays.push({ overlay, media: mediaOf(timeline, overlay.media), startF, lengthF, lane });
  }

  const markers = timeline.markers.map((item) => {
    const startF = Math.min(Math.max(framesOf(item.at_s, fps), 0), Math.max(totalF - 1, 0));
    const lengthF = Math.max(1, Math.min(framesOf(item.length_s, fps), totalF - startF));
    return { item, startF, lengthF };
  });

  const captions = timeline.captions.flatMap((item) => {
    const startF = Math.max(framesOf(item.start_s, fps), 0);
    const lengthF = Math.min(framesOf(item.end_s, fps), totalF) - startF;
    return lengthF > 0 ? [{ item, startF, lengthF }] : [];
  });

  return { timeline, clips, tracks, overlays, markers, captions, totalF };
}

/**
 * Returns the clip of the main track that an editor shows at frame `at`: the last one whose edit
 * point is at or before it (the first clip for a frame before the start).
 */
export function clipAt(placed: PlacedTimeline, at: number): { placed: PlacedClip; index: number } {
  let index = 0;
  placed.clips.forEach((clip, at2) => {
    if (clip.editF <= at) index = at2;
  });
  const clip = placed.clips[index];
  if (clip === undefined) throw new Error('the timeline has no clips');
  return { placed: clip, index };
}

/**
 * What a format keeps of the timeline, and what it drops or keeps only as data an editor does
 * not use, in short lines for the export report. Only the parts this timeline has are listed.
 */
export interface FormatReport {
  /**
   * What an editor gets.
   */
  keeps: string[];
  /**
   * What is lost, or kept only as data an editor ignores.
   */
  drops: string[];
}

/**
 * Lists what OpenTimelineIO and FCPXML keep and drop of this timeline.
 */
export function formatReports(placed: PlacedTimeline): {
  otio: FormatReport;
  fcpxml: FormatReport;
} {
  const { timeline } = placed;
  const otio: FormatReport = { keeps: [], drops: [] };
  const fcpxml: FormatReport = { keeps: [], drops: [] };
  const both = (line: string) => {
    otio.keeps.push(line);
    fcpxml.keeps.push(line);
  };
  const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

  both(
    `${count(placed.clips.length, 'clip')} on the main track, with their in and out points and media references`,
  );
  const transitions = placed.clips.filter((clip) => clip.transitionF > 0);
  const dips = transitions.filter((clip) => clip.clip.transition.type === 'dip').length;
  const fades = transitions.length - dips;
  if (fades > 0) {
    otio.keeps.push(`${count(fades, 'crossfade')} as SMPTE dissolves`);
    fcpxml.keeps.push(
      `${count(fades, 'crossfade')} as Cross Dissolve transitions (picture and sound)`,
    );
  }
  if (dips > 0) {
    otio.drops.push(`dips to black (${dips}) become dissolves; the dip is kept in metadata`);
    fcpxml.drops.push(`dips to black (${dips}) become Cross Dissolve transitions`);
  }
  const titles = timeline.clips.filter((clip) => clip.kind === 'title').length;
  if (titles > 0) {
    both(`${count(titles, 'title card')} as drawn PNG stills`);
    otio.drops.push('title text cannot be edited (the text is kept in metadata)');
    fcpxml.drops.push('title text cannot be edited');
  }
  const levels =
    timeline.clips.some((clip) => clip.level_db !== 0) ||
    timeline.tracks.some((track) => track.level_db !== 0);
  if (levels) {
    fcpxml.keeps.push('clip and track levels (volume adjustments)');
    otio.drops.push(
      'clip and track levels (kept in metadata only; OpenTimelineIO has no standard gain)',
    );
  }
  if (placed.clips.some((item) => item.clip.kind === 'video' && item.media.audio)) {
    otio.keeps.push("the clips' own sound on A1, under V1");
    fcpxml.keeps.push("the clips' own sound, in each clip");
  }
  if (placed.tracks.length > 0) {
    otio.keeps.push(`${count(placed.tracks.length, 'sound track')} on audio tracks of their own`);
    fcpxml.keeps.push(`${count(placed.tracks.length, 'sound track')} as connected audio clips`);
  }
  if (timeline.tracks.some((track) => track.fade_in_s > 0 || track.fade_out_s > 0)) {
    otio.drops.push('sound fades (kept in metadata)');
    fcpxml.drops.push('sound fades');
  }
  if (placed.overlays.length > 0) {
    otio.keeps.push(`${count(placed.overlays.length, 'overlay')} on an upper video track`);
    fcpxml.keeps.push(
      `${count(placed.overlays.length, 'overlay')} as connected clips above the picture`,
    );
    if (timeline.overlays.some((overlay) => overlay.box !== undefined || overlay.fade_s > 0)) {
      otio.drops.push('overlay position, size and fades (kept in metadata)');
      fcpxml.drops.push('overlay position, size and fades (each overlay fits the frame)');
    }
  }
  if (timeline.clips.some((clip) => clip.kind !== 'title')) {
    fcpxml.keeps.push(
      `the fit of other frame sizes (${timeline.fit === 'cover' ? 'fill' : 'fit'})`,
    );
    otio.drops.push(`the fit of other frame sizes (${timeline.fit}; kept in metadata)`);
  }
  if (placed.markers.length > 0) {
    otio.keeps.push(
      `${count(placed.markers.length, 'review note')} as markers (red open, green addressed)`,
    );
    fcpxml.keeps.push(
      `${count(placed.markers.length, 'review note')} as to-do markers (done when addressed)`,
    );
  }
  if (placed.captions.length > 0) {
    fcpxml.keeps.push(`${count(placed.captions.length, 'caption')} as an iTT caption lane`);
    otio.drops.push(
      `${count(placed.captions.length, 'caption')}: OpenTimelineIO has no caption track (cues in metadata; the .srt beside the file)`,
    );
  }
  return { otio, fcpxml };
}
