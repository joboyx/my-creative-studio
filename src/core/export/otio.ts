import type { ExportMedia, PlacedClip, PlacedTimeline } from './timeline.js';

/**
 * Writes a placed timeline as OpenTimelineIO JSON (`.otio`, the `otio_json` format), with the
 * schema versions that OpenTimelineIO 0.17 and 0.18 write.
 *
 * Tracks: `V1` holds the clips with a dissolve at each crossfade or dip; `V2` the overlays, when
 * there are any; `A1` the clips' own sound (a gap where a clip has none); one audio track per
 * sound track of the edit. The review notes are markers on the stack. What OpenTimelineIO has no
 * standard field for (levels, fades, the fit, title text, overlay boxes, captions) is kept under
 * `metadata.mycs`, where an editor ignores it and a script can read it.
 *
 * @module
 */

type Json = Record<string, unknown>;

/**
 * The marker colours: an open note is red, an addressed one green.
 */
const MARKER_OPEN = 'RED';
const MARKER_DONE = 'GREEN';

function rationalTime(frames: number, rate: number): Json {
  return { OTIO_SCHEMA: 'RationalTime.1', rate, value: frames };
}

function timeRange(start: number, length: number, rate: number): Json {
  return {
    OTIO_SCHEMA: 'TimeRange.1',
    duration: rationalTime(length, rate),
    start_time: rationalTime(start, rate),
  };
}

function reference(media: ExportMedia, rate: number): Json {
  return {
    OTIO_SCHEMA: 'ExternalReference.1',
    metadata: {},
    name: media.name,
    available_range:
      media.duration_s === null
        ? null
        : timeRange(0, Math.round(media.duration_s * rate + 1e-9), rate),
    available_image_bounds: null,
    target_url: media.url,
  };
}

function clip(
  name: string,
  media: ExportMedia,
  start: number,
  length: number,
  rate: number,
  metadata: Json,
): Json {
  return {
    OTIO_SCHEMA: 'Clip.2',
    metadata: { mycs: metadata },
    name,
    source_range: timeRange(start, length, rate),
    effects: [],
    markers: [],
    enabled: true,
    media_references: { DEFAULT_MEDIA: reference(media, rate) },
    active_media_reference_key: 'DEFAULT_MEDIA',
  };
}

function gap(length: number, rate: number): Json {
  return {
    OTIO_SCHEMA: 'Gap.1',
    metadata: {},
    name: '',
    source_range: timeRange(0, length, rate),
    effects: [],
    markers: [],
    enabled: true,
  };
}

function transition(placed: PlacedClip, rate: number): Json {
  return {
    OTIO_SCHEMA: 'Transition.1',
    metadata: { mycs: { type: placed.clip.transition.type } },
    name: placed.clip.transition.type === 'dip' ? 'Dip to black' : 'Cross dissolve',
    in_offset: rationalTime(placed.beforeF, rate),
    out_offset: rationalTime(placed.transitionF - placed.beforeF, rate),
    transition_type: 'SMPTE_Dissolve',
  };
}

function track(name: string, kind: 'Video' | 'Audio', children: Json[], metadata: Json = {}): Json {
  return {
    OTIO_SCHEMA: 'Track.1',
    metadata,
    name,
    source_range: null,
    effects: [],
    markers: [],
    enabled: true,
    children,
    kind,
  };
}

function clipMetadata(placed: PlacedClip): Json {
  const { clip } = placed;
  return {
    asset: clip.media.startsWith('title-') ? null : clip.media,
    kind: clip.kind,
    level_db: clip.level_db,
    ...(clip.title === undefined ? {} : { title: clip.title }),
  };
}

/**
 * Returns the OpenTimelineIO JSON object of a placed timeline.
 */
export function toOtio(placed: PlacedTimeline): Json {
  const { timeline } = placed;
  const rate = timeline.fps;

  const video: Json[] = [];
  placed.clips.forEach((item) => {
    if (item.transitionF > 0) video.push(transition(item, rate));
    video.push(
      clip(item.clip.name, item.media, item.sourceF, item.visibleF, rate, clipMetadata(item)),
    );
  });
  const tracks = [track('V1', 'Video', video)];

  if (placed.overlays.length > 0) {
    const children: Json[] = [];
    let at = 0;
    for (const item of [...placed.overlays].sort((a, b) => a.startF - b.startF)) {
      // One upper track: an overlay that starts inside the one before starts at its end.
      const start = Math.max(item.startF, at);
      const length = item.startF + item.lengthF - start;
      if (length <= 0) continue;
      if (start > at) children.push(gap(start - at, rate));
      children.push(
        clip(item.media.name, item.media, 0, length, rate, {
          asset: item.overlay.media,
          fade_s: item.overlay.fade_s,
          ...(item.overlay.box === undefined ? {} : { box: item.overlay.box }),
        }),
      );
      at = start + length;
    }
    tracks.push(track('V2', 'Video', children));
  }

  if (placed.clips.some((item) => item.clip.kind === 'video' && item.media.audio)) {
    const children: Json[] = [];
    const sounds = placed.clips.map((item) => item.clip.kind === 'video' && item.media.audio);
    placed.clips.forEach((item, index) => {
      if (item.transitionF > 0 && sounds[index] === true && sounds[index - 1] === true) {
        children.push(transition(item, rate));
      }
      children.push(
        sounds[index] === true
          ? clip(item.clip.name, item.media, item.sourceF, item.visibleF, rate, clipMetadata(item))
          : gap(item.visibleF, rate),
      );
    });
    tracks.push(track('A1', 'Audio', children));
  }

  placed.tracks.forEach((item, index) => {
    const children: Json[] = [];
    if (item.startF > 0) children.push(gap(item.startF, rate));
    children.push(
      clip(item.track.name, item.media, item.sourceF, item.lengthF, rate, {
        asset: item.track.media,
        level_db: item.track.level_db,
        fade_in_s: item.track.fade_in_s,
        fade_out_s: item.track.fade_out_s,
      }),
    );
    tracks.push(track(`A${index + 2}`, 'Audio', children));
  });

  const markers = placed.markers.map(({ item, startF, lengthF }) => ({
    OTIO_SCHEMA: 'Marker.2',
    metadata: { mycs: { note: item.note } },
    name: item.name,
    color: item.done ? MARKER_DONE : MARKER_OPEN,
    marked_range: timeRange(startF, lengthF, rate),
    comment: item.comment,
  }));

  return {
    OTIO_SCHEMA: 'Timeline.1',
    metadata: {
      mycs: {
        size: { width: timeline.width, height: timeline.height },
        fps: timeline.fps,
        fit: timeline.fit,
        captions: placed.captions.map(({ item }) => item),
      },
    },
    name: timeline.name,
    global_start_time: null,
    tracks: {
      OTIO_SCHEMA: 'Stack.1',
      metadata: {},
      name: 'tracks',
      source_range: null,
      effects: [],
      markers,
      enabled: true,
      children: tracks,
    },
  };
}

/**
 * Returns the `.otio` file text of a placed timeline: indented JSON, as OpenTimelineIO writes it.
 */
export function otioText(placed: PlacedTimeline): string {
  return `${JSON.stringify(toOtio(placed), null, 4)}\n`;
}
