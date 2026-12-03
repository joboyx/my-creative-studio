import { type ExportMedia, type PlacedTimeline, clipAt } from './timeline.js';

/**
 * Writes a placed timeline as FCPXML 1.10 (Final Cut Pro 10.6 and later; DaVinci Resolve imports
 * it too).
 *
 * The clips sit in the primary storyline (`spine`) with a Cross Dissolve at each crossfade or
 * dip; stills and title cards are `video` elements, video stretches `asset-clip` elements with
 * the fit (`adjust-conform`) and their level (`adjust-volume`). The sound tracks, overlays and
 * captions are connected to the clip that plays where they start (negative lanes below,
 * positive lanes above), with times in that clip's own time, as FCPXML wants. The review notes
 * are to-do markers on the clip they fall in. Every time is a whole number of frames of the
 * sequence.
 *
 * @module
 */

/**
 * The FCPXML version written; the DTD of the same version validates it.
 */
export const FCPXML_VERSION = '1.10';

/**
 * The effect ids of Final Cut Pro's built-in Cross Dissolve and audio crossfade transitions.
 */
const CROSS_DISSOLVE_UID = 'FxPlug:4731E73A-8DAC-4113-9A30-AE85B1761265';
const AUDIO_CROSSFADE_UID = 'FFAudioTransition';

/**
 * The role of the captions: iTT, Final Cut Pro's own caption format, in English.
 */
const CAPTION_ROLE = 'iTT?captionFormat=ITT.en';

/**
 * The length of one frame at `fps` as a fraction of a second: `1/30` for 30 fps, `1001/30000`
 * for 29.97 fps, else hundredths.
 */
export function frameDuration(fps: number): { num: number; den: number } {
  if (Number.isInteger(fps)) return { num: 1, den: fps };
  const ntsc = Math.round(fps * 1.001);
  if (Math.abs(fps * 1.001 - ntsc) < 0.001) return { num: 1001, den: ntsc * 1000 };
  return { num: 100, den: Math.round(fps * 100) };
}

/**
 * The indent of the `spine` element and of the clips in it.
 */
const SPINE = ' '.repeat(10);
const STORY = ' '.repeat(12);

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/**
 * An FCPXML time: `frames` frames at `fps` as a reduced fraction of a second (`3s`, `91/30s`,
 * `3003/1000s`), or `0s`.
 */
export function fcpTime(frames: number, fps: number): string {
  if (frames === 0) return '0s';
  const { num, den } = frameDuration(fps);
  const top = frames * num;
  const divisor = gcd(Math.abs(top), den);
  const n = top / divisor;
  const d = den / divisor;
  return d === 1 ? `${n}s` : `${n}/${d}s`;
}

function escape(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll('\n', '&#10;');
}

function attrs(values: Record<string, string | number | undefined>): string {
  return Object.entries(values)
    .filter((entry): entry is [string, string | number] => entry[1] !== undefined)
    .map(([key, value]) => ` ${key}="${escape(String(value))}"`)
    .join('');
}

function element(
  name: string,
  values: Record<string, string | number | undefined>,
  children: string[] = [],
  indent = '',
): string {
  if (children.length === 0) return `${indent}<${name}${attrs(values)}/>`;
  return [`${indent}<${name}${attrs(values)}>`, ...children, `${indent}</${name}>`].join('\n');
}

/**
 * Returns the FCPXML document of a placed timeline.
 */
export function fcpxmlText(placed: PlacedTimeline): string {
  const { timeline } = placed;
  const { fps } = timeline;
  const t = (frames: number) => fcpTime(frames, fps);
  const { num, den } = frameDuration(fps);
  const sequenceFrame = num === 1 ? `1/${den}s` : `${num}/${den}s`;

  // Resources: the sequence format, one format per picture size and rate, the effects, the assets.
  const resources: string[] = [];
  const formats = new Map<string, string>();
  const formatId = (key: string, values: Record<string, string | number | undefined>) => {
    const known = formats.get(key);
    if (known !== undefined) return known;
    const id = `r${formats.size + 1}`;
    formats.set(key, id);
    resources.push(element('format', { id, ...values }, [], '    '));
    return id;
  };
  const sequenceFormat = formatId(`${timeline.width}x${timeline.height}@${sequenceFrame}`, {
    frameDuration: sequenceFrame,
    width: timeline.width,
    height: timeline.height,
  });
  let next = 0;
  const allocate = () => `a${++next}`;
  const transitions = placed.clips.some((item) => item.transitionF > 0);
  const dissolve = transitions ? allocate() : undefined;
  const crossfade = transitions ? allocate() : undefined;
  if (dissolve !== undefined && crossfade !== undefined) {
    resources.push(
      element(
        'effect',
        { id: dissolve, name: 'Cross Dissolve', uid: CROSS_DISSOLVE_UID },
        [],
        '    ',
      ),
      element(
        'effect',
        { id: crossfade, name: 'Audio Crossfade', uid: AUDIO_CROSSFADE_UID },
        [],
        '    ',
      ),
    );
  }
  const assetIds = new Map<string, string>();
  const assetOf = (media: ExportMedia): string => {
    const known = assetIds.get(media.key);
    if (known !== undefined) return known;
    let format: string | undefined;
    if (media.kind === 'video' && media.width !== null && media.height !== null) {
      const frame = frameDuration(media.fps ?? fps);
      const value = frame.num === 1 ? `1/${frame.den}s` : `${frame.num}/${frame.den}s`;
      format = formatId(`${media.width}x${media.height}@${value}`, {
        frameDuration: value,
        width: media.width,
        height: media.height,
      });
    } else if (media.kind === 'image' && media.width !== null && media.height !== null) {
      /*
       * A still has no rate of its own; its format takes the sequence's frame length, which
       * readers that time every clip by its format (the OpenTimelineIO adapter) need. The asset
       * duration of 0 s marks it as a still.
       */
      format = formatId(`${media.width}x${media.height}@${sequenceFrame}`, {
        frameDuration: sequenceFrame,
        width: media.width,
        height: media.height,
      });
    }
    const id = allocate();
    assetIds.set(media.key, id);
    const duration =
      media.duration_s === null ? '0s' : t(Math.round(media.duration_s * fps + 1e-9));
    resources.push(
      element(
        'asset',
        {
          id,
          name: media.name,
          start: '0s',
          duration,
          hasVideo: media.kind === 'audio' ? undefined : '1',
          format,
          hasAudio: media.audio ? '1' : undefined,
          audioSources: media.audio ? '1' : undefined,
          audioChannels: media.audio ? '2' : undefined,
          audioRate: media.audio ? '48000' : undefined,
        },
        [element('media-rep', { kind: 'original-media', src: media.url }, [], '      ')],
        '    ',
      ),
    );
    return id;
  };

  // What is connected to each clip of the storyline, and its markers.
  const anchors = placed.clips.map(() => [] as string[]);
  const markers = placed.clips.map(() => [] as string[]);
  const local = (frame: number) => {
    const { placed: parent, index } = clipAt(placed, frame);
    return { index, offset: parent.sourceF + (frame - parent.editF) };
  };
  const inner = `${STORY}  `;
  placed.tracks.forEach((item, at) => {
    const { index, offset } = local(item.startF);
    const volume =
      item.track.level_db === 0
        ? []
        : [element('adjust-volume', { amount: `${item.track.level_db}dB` }, [], `${inner}  `)];
    anchors[index]?.push(
      element(
        'asset-clip',
        {
          ref: assetOf(item.media),
          lane: -(at + 1),
          offset: t(offset),
          name: item.track.name,
          start: t(item.sourceF),
          duration: t(item.lengthF),
          srcEnable: item.media.kind === 'video' ? 'audio' : undefined,
        },
        volume,
        inner,
      ),
    );
  });
  for (const item of placed.overlays) {
    const { index, offset } = local(item.startF);
    anchors[index]?.push(
      element(
        'video',
        {
          ref: assetOf(item.media),
          lane: item.lane,
          offset: t(offset),
          name: item.media.name,
          start: '0s',
          duration: t(item.lengthF),
        },
        [],
        inner,
      ),
    );
  }
  const captionLane = Math.max(0, ...placed.overlays.map((item) => item.lane)) + 1;
  placed.captions.forEach(({ item, startF, lengthF }, at) => {
    const { index, offset } = local(startF);
    const style = `ts${at + 1}`;
    anchors[index]?.push(
      [
        `${inner}<caption${attrs({ lane: captionLane, offset: t(offset), name: item.text.split('\n')[0], duration: t(lengthF), role: CAPTION_ROLE })}>`,
        `${inner}  <text placement="bottom"><text-style ref="${style}">${escape(item.text).replaceAll('&#10;', '\n')}</text-style></text>`,
        `${inner}  <text-style-def id="${style}"><text-style font="Helvetica" fontSize="13" fontColor="1 1 1 1" backgroundColor="0 0 0 1"/></text-style-def>`,
        `${inner}</caption>`,
      ].join('\n'),
    );
  });
  for (const { item, startF, lengthF } of placed.markers) {
    const { index, offset } = local(startF);
    markers[index]?.push(
      element(
        'marker',
        {
          start: t(offset),
          duration: t(lengthF),
          value: item.name,
          completed: item.done ? '1' : '0',
          note: item.comment === '' ? undefined : item.comment,
        },
        [],
        inner,
      ),
    );
  }

  const conform = timeline.fit === 'cover' ? 'fill' : 'fit';
  const spine: string[] = [];
  placed.clips.forEach((item, index) => {
    if (item.transitionF > 0 && dissolve !== undefined && crossfade !== undefined) {
      spine.push(
        element(
          'transition',
          {
            name: 'Cross Dissolve',
            offset: t(item.startF),
            duration: t(item.transitionF),
          },
          [
            element('filter-video', { ref: dissolve, name: 'Cross Dissolve' }, [], inner),
            element('filter-audio', { ref: crossfade, name: 'Audio Crossfade' }, [], inner),
          ],
          STORY,
        ),
      );
    }
    const ref = assetOf(item.media);
    const timing = {
      offset: t(item.editF),
      name: item.clip.name,
      start: t(item.sourceF),
      duration: t(item.visibleF),
    };
    const own = item.clip.kind === 'video';
    /*
     * A still sits in a `clip` around its `video`, as Final Cut Pro writes one: the clip carries
     * the timing, the fit, what is connected to it and the markers.
     */
    const children = [
      element('adjust-conform', { type: conform }, [], inner),
      ...(own && item.clip.level_db !== 0
        ? [element('adjust-volume', { amount: `${item.clip.level_db}dB` }, [], inner)]
        : []),
      ...(own
        ? []
        : [
            element(
              'video',
              { ref, offset: '0s', name: item.media.name, start: '0s', duration: t(item.lengthF) },
              [],
              inner,
            ),
          ]),
      ...(anchors[index] ?? []),
      ...(markers[index] ?? []),
    ];
    spine.push(
      own
        ? element('asset-clip', { ref, ...timing }, children, STORY)
        : element('clip', { ...timing, format: sequenceFormat, tcFormat: 'NDF' }, children, STORY),
    );
  });

  const sequence = element(
    'sequence',
    {
      format: sequenceFormat,
      duration: t(placed.totalF),
      tcStart: '0s',
      tcFormat: 'NDF',
      audioLayout: 'stereo',
      audioRate: '48k',
    },
    [[`${SPINE}<spine>`, ...spine, `${SPINE}</spine>`].join('\n')],
    '        ',
  );
  const project = element('project', { name: timeline.name }, [sequence], '      ');
  const library = [
    '  <library>',
    `    <event${attrs({ name: timeline.name })}>`,
    // No re-indent of the nested text: a caption's line breaks are part of its text.
    project,
    '    </event>',
    '  </library>',
  ].join('\n');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE fcpxml>',
    `<fcpxml version="${FCPXML_VERSION}">`,
    '  <resources>',
    ...resources,
    '  </resources>',
    library,
    '</fcpxml>',
    '',
  ].join('\n');
}
