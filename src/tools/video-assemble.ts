import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { type EncodeArgs, videoEncodeArgs } from '../core/accel.js';
import { type EditList, editList, editTimeline } from '../core/schema/edit-list.js';
import type { AssetRecord } from '../core/schema/asset.js';
import { assetFile, findAsset } from '../core/tools/assets.js';
import { type ToolCheckResult, ToolFailure, type ToolRun } from '../core/tools/contract.js';
import { DELIVERABLE_NAME } from '../core/versions.js';
import { type Interval, parseBlackdetect, probeMedia, runMedia } from './ffmpeg.js';
import { encodeVideo, encoderSettings, stepOutput } from './encode.js';
import { makePreview } from './preview.js';
import { notRun, round3 } from './measure.js';
import { socialThresholds } from './profile.js';
import { drawTitleCard } from './title-card.js';

/**
 * The audio of an assembled version: AAC stereo at 48 kHz.
 */
const AUDIO_RATE = 48_000;

/**
 * One clip of the list with the file it plays and how ffmpeg reads it.
 */
interface ClipInput {
  /**
   * The ffmpeg input arguments that read the clip (seek, length, loop).
   */
  args: string[];
  /**
   * True when the input has a sound stream the clip plays.
   */
  sound: boolean;
  /**
   * The length of the clip in seconds.
   */
  length: number;
  /**
   * For a video stretch: the file and the stretch, to find its own black frames.
   */
  stretch?: { file: string; in: number };
}

/**
 * Reads and checks the edit list asset; throws a ToolFailure that names the problem.
 */
export function readEditList(file: string): EditList {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new ToolFailure(
      `the edit list is not JSON: ${error instanceof Error ? error.message : String(error)}`,
      'pass the asset_id of an edit list JSON file (schemas/edit-list.schema.json)',
    );
  }
  const parsed = editList.safeParse(raw);
  if (!parsed.success) {
    throw new ToolFailure(
      `the edit list does not match its schema: ${z.prettifyError(parsed.error).replaceAll('\n', ' ')}`,
      'fix the edit list against schemas/edit-list.schema.json, add it again with mycs asset add and run video.assemble with the new asset_id',
    );
  }
  return parsed.data;
}

function asset(
  projectDir: string,
  id: string,
  types: readonly string[],
  what: string,
): AssetRecord {
  const record = findAsset(projectDir, id);
  if (record === undefined) {
    throw new ToolFailure(
      `${what} names ${id}, which is not an asset of this project`,
      'use an asset_id that mycs asset add or mycs run <tool> printed',
    );
  }
  if (!types.includes(record.type)) {
    throw new ToolFailure(
      `${what} names ${id}, which is ${record.type}; it needs ${types.join(' or ')}`,
      'point the edit list at an asset of the right type',
    );
  }
  return record;
}

/**
 * The filter that brings one picture to the frame size and rate: `cover` crops to fill the frame,
 * `contain` fits it inside on black.
 */
function fitFilter(list: EditList): string {
  const { width, height } = list.size;
  return list.fit === 'cover'
    ? `scale=${width}:${height}:force_original_aspect_ratio=increase:flags=lanczos,crop=${width}:${height}`
    : `scale=${width}:${height}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`;
}

/**
 * Builds the ffmpeg arguments that render an edit list: one input per clip (and a silent input
 * for a clip without sound), per overlay and per track; each clip scaled to the frame, set to
 * the frame rate and cut to its exact length; the clips joined in order with `concat` (cut),
 * `xfade` fade (crossfade) or fadeblack (dip) and `acrossfade` for the sound; the overlays laid
 * over the picture between their times; the tracks mixed under the clips' sound at their levels.
 * The picture is encoded with `encode` (see `videoEncodeArgs`; libx264 CRF 18 by default); its
 * `decode` options (hardware decode to system memory, see `encodeVideo`) go before each video
 * clip's input, and `audio` holds the audio codec options (AAC by default).
 */
export function assembleArgs(
  list: EditList,
  clips: readonly ClipInput[],
  overlays: readonly string[],
  tracks: readonly string[],
  out: string,
  encode: EncodeArgs & { decode?: string[] } = videoEncodeArgs('libx264', { crf: 18 }),
  audioCodec: readonly string[] = ['-c:a', 'aac', '-b:a', '192k'],
): string[] {
  const timeline = editTimeline(list);
  const inputs: string[] = [];
  const graph: string[] = [];
  let index = 0;
  const fps = String(list.fps);
  clips.forEach((clip, at) => {
    const video = index++;
    inputs.push(...(clip.stretch === undefined ? [] : (encode.decode ?? [])), ...clip.args);
    let audio = `${video}:a`;
    if (!clip.sound) {
      audio = `${index++}:a`;
      inputs.push(
        '-f',
        'lavfi',
        '-t',
        String(clip.length),
        '-i',
        `anullsrc=r=${AUDIO_RATE}:cl=stereo`,
      );
    }
    const level = list.clips[at]?.level_db ?? 0;
    graph.push(
      `[${video}:v]${fitFilter(list)},setsar=1,fps=${fps},format=yuv420p,` +
        `tpad=stop_mode=clone:stop_duration=${clip.length},trim=duration=${clip.length},setpts=PTS-STARTPTS[v${at}]`,
      `[${audio}]aresample=${AUDIO_RATE},aformat=sample_fmts=fltp:channel_layouts=stereo,` +
        `volume=${level}dB,apad,atrim=duration=${clip.length},asetpts=PTS-STARTPTS[a${at}]`,
    );
  });
  let video = 'v0';
  let audio = 'a0';
  for (const placed of timeline.clips.slice(1)) {
    const at = placed.index;
    const nextVideo = `jv${at}`;
    const nextAudio = `ja${at}`;
    const { type, duration } = placed.transition;
    if (type === 'cut') {
      graph.push(
        `[${video}][${audio}][v${at}][a${at}]concat=n=2:v=1:a=1[${nextVideo}][${nextAudio}]`,
      );
    } else {
      const xfade = type === 'dip' ? 'fadeblack' : 'fade';
      graph.push(
        `[${video}][v${at}]xfade=transition=${xfade}:duration=${duration}:offset=${round3(placed.start)}[${nextVideo}]`,
        `[${audio}][a${at}]acrossfade=d=${duration}:c1=tri:c2=tri[${nextAudio}]`,
      );
    }
    video = nextVideo;
    audio = nextAudio;
  }
  list.overlays.forEach((overlay, at) => {
    const input = index++;
    inputs.push(
      '-loop',
      '1',
      '-framerate',
      fps,
      '-t',
      String(overlay.end),
      '-i',
      overlays[at] ?? '',
    );
    const fade =
      overlay.fade > 0
        ? `,fade=t=in:st=${overlay.start}:d=${overlay.fade}:alpha=1,fade=t=out:st=${round3(overlay.end - overlay.fade)}:d=${overlay.fade}:alpha=1`
        : '';
    const scale =
      overlay.box === undefined
        ? `scale=${list.size.width}:${list.size.height}:force_original_aspect_ratio=decrease`
        : `scale=${overlay.box.width}:-2`;
    const x = overlay.box?.x ?? '(W-w)/2';
    const y = overlay.box?.y ?? '(H-h)/2';
    graph.push(
      `[${input}:v]format=rgba,${scale}${fade}[o${at}]`,
      `[${video}][o${at}]overlay=x=${x}:y=${y}:eof_action=pass:enable='between(t,${overlay.start},${overlay.end})'[ov${at}]`,
    );
    video = `ov${at}`;
  });
  if (list.tracks.length > 0) {
    const mixed = [audio];
    list.tracks.forEach((track, at) => {
      const input = index++;
      const length = track.out === undefined ? [] : ['-t', String(track.out - track.in)];
      inputs.push('-ss', String(track.in), ...length, '-i', tracks[at] ?? '');
      // The track plays to its out, or to the end of the timeline when that comes first.
      const plays = Math.min(
        track.out === undefined ? Number.POSITIVE_INFINITY : track.out - track.in,
        timeline.duration - track.start,
      );
      const fades = [
        track.fade_in > 0 ? `afade=t=in:st=0:d=${track.fade_in}` : '',
        track.fade_out > 0
          ? `afade=t=out:st=${round3(Math.max(0, plays - track.fade_out))}:d=${track.fade_out}`
          : '',
      ].filter((part) => part !== '');
      const delay = Math.round(track.start * 1000);
      graph.push(
        `[${input}:a]aresample=${AUDIO_RATE},aformat=sample_fmts=fltp:channel_layouts=stereo,` +
          `${[...fades, `volume=${track.level_db}dB`, `adelay=${delay}:all=1`].join(',')}[t${at}]`,
      );
      mixed.push(`t${at}`);
    });
    graph.push(
      `${mixed.map((label) => `[${label}]`).join('')}amix=inputs=${mixed.length}:duration=first:normalize=0[mix]`,
    );
    audio = 'mix';
  }
  let picture = video;
  if (encode.filter !== undefined) {
    graph.push(`[${video}]${encode.filter}[venc]`);
    picture = 'venc';
  }
  return [
    '-v',
    'error',
    '-y',
    ...encode.input,
    ...inputs,
    '-filter_complex',
    graph.join(';'),
    '-map',
    `[${picture}]`,
    '-map',
    `[${audio}]`,
    '-t',
    String(round3(timeline.duration)),
    ...encode.output,
    '-r',
    fps,
    ...audioCodec,
    '-ar',
    String(AUDIO_RATE),
    '-map_metadata',
    '-1',
    '-movflags',
    '+faststart',
    out,
  ];
}

/**
 * The stretches of the timeline where black is content, not a gap: a still or a title card (the
 * tool draws it as given), the middle of a dip to black, and the black frames of a video
 * stretch's own source (a night sky stays black).
 */
async function contentBlack(
  list: EditList,
  clips: readonly ClipInput[],
  threshold: { black_min_s: number; black_pixel_threshold: number },
): Promise<Interval[]> {
  const timeline = editTimeline(list);
  const allowed: Interval[] = [];
  for (const placed of timeline.clips) {
    if (placed.transition.type === 'dip') {
      allowed.push({ start: placed.start, end: placed.start + placed.transition.duration });
    }
    const clip = clips[placed.index];
    if (clip?.stretch === undefined) {
      allowed.push({ start: placed.start, end: placed.end });
      continue;
    }
    const { stderr } = await runMedia('ffmpeg', [
      '-hide_banner',
      '-nostats',
      '-ss',
      String(clip.stretch.in),
      '-t',
      String(clip.length),
      '-i',
      clip.stretch.file,
      '-map',
      '0:v:0',
      '-vf',
      `blackdetect=d=${threshold.black_min_s}:pix_th=${threshold.black_pixel_threshold}`,
      '-f',
      'null',
      '-',
    ]);
    for (const black of parseBlackdetect(stderr)) {
      allowed.push({ start: placed.start + black.start, end: placed.start + black.end });
    }
  }
  return allowed;
}

/**
 * The black stretches of the rendered version that no content explains (see `contentBlack`),
 * with a margin of `margin` seconds at each end of an allowed stretch: blackdetect ends a stretch
 * at the start of its last frame, and finds nothing shorter than its minimum length.
 */
export function blackGaps(
  black: readonly Interval[],
  allowed: readonly Interval[],
  margin: number,
): Interval[] {
  return black.filter(
    (stretch) =>
      !allowed.some(
        (ok) =>
          stretch.start >= ok.start - margin - 0.001 && stretch.end <= ok.end + margin + 0.001,
      ),
  );
}

/**
 * `video.assemble`: renders an edit list (an asset, `schemas/edit-list.schema.json`) into the next
 * version of a deliverable: the clips in order at the list's frame size and rate, joined by cuts,
 * crossfades or dips to black, title cards drawn with the bundled font, overlays over the picture
 * and the tracks mixed under the clips' sound. Every asset the list names becomes a parent of the
 * version, so its lineage and rights reach the sources. Checks: the duration matches the list's
 * timeline within one frame, the frame size and rate, no black gap that no source or dip
 * explains, and one sound stream that runs the whole length.
 */
export const videoAssemble: ToolRun = async (input) => {
  const listAsset = input.assets['list'];
  if (listAsset === undefined) throw new Error('the list input is required');
  const deliverable = String(input.values['deliverable']);
  if (!DELIVERABLE_NAME.test(deliverable)) {
    throw new ToolFailure(
      `"${deliverable}" is not a deliverable name`,
      'use lowercase letters, digits and -, such as cut-16x9',
    );
  }
  const list = readEditList(listAsset.file);
  let timeline: ReturnType<typeof editTimeline>;
  try {
    timeline = editTimeline(list);
  } catch (error) {
    throw new ToolFailure(
      `the edit list has no valid timeline: ${error instanceof Error ? error.message : String(error)}`,
      'fix the clip lengths and transitions in the edit list',
    );
  }
  const parents: AssetRecord[] = [];
  const fileOf = (record: AssetRecord) => assetFile(input.projectDir, record);
  const clips: ClipInput[] = [];
  // The codec of the first video clip picks the decoder; one ffmpeg decodes every clip the same way.
  let firstCodec: string | undefined;
  for (const [at, clip] of list.clips.entries()) {
    const what = `clip ${at + 1}`;
    const length = timeline.clips[at]?.length ?? 0;
    if ('title' in clip) {
      const png = join(input.outDir, `title-${at + 1}.png`);
      writeFileSync(png, drawTitleCard(clip, list.size.width, list.size.height));
      clips.push({
        args: ['-loop', '1', '-framerate', String(list.fps), '-t', String(length), '-i', png],
        sound: false,
        length,
      });
      continue;
    }
    if ('in' in clip) {
      const record = asset(input.projectDir, clip.asset, ['video'], what);
      parents.push(record);
      const file = fileOf(record);
      const info = await probeMedia(file);
      firstCodec ??= info.video?.codec;
      if (clip.out > info.duration_s + 0.001) {
        throw new ToolFailure(
          `${what} ends at ${clip.out} s, past the end of ${record.id} (${round3(info.duration_s)} s)`,
          `set its out to at most ${round3(info.duration_s)}`,
        );
      }
      clips.push({
        args: ['-ss', String(clip.in), '-t', String(length), '-i', file],
        sound: info.audio !== undefined,
        length,
        stretch: { file, in: clip.in },
      });
      continue;
    }
    const record = asset(input.projectDir, clip.asset, ['image'], what);
    parents.push(record);
    clips.push({
      args: [
        '-loop',
        '1',
        '-framerate',
        String(list.fps),
        '-t',
        String(length),
        '-i',
        fileOf(record),
      ],
      sound: false,
      length,
    });
  }
  const overlays = list.overlays.map((overlay, at) => {
    if (!(overlay.end > overlay.start)) {
      throw new ToolFailure(
        `overlay ${at + 1} ends before it starts`,
        'set its end after its start',
      );
    }
    const record = asset(input.projectDir, overlay.asset, ['image'], `overlay ${at + 1}`);
    parents.push(record);
    return fileOf(record);
  });
  const tracks = list.tracks.map((track, at) => {
    const record = asset(input.projectDir, track.asset, ['audio', 'video'], `track ${at + 1}`);
    parents.push(record);
    return fileOf(record);
  });

  // The assembled version feeds the delivery: an intermediate (see proresIntermediates).
  const out = stepOutput(input, input.outDir, deliverable, true);
  // assembleArgs sets the sample rate; a ProRes intermediate carries PCM, else AAC.
  const audioCodec = out.endsWith('.mov') ? ['-c:a', 'pcm_s16le'] : ['-c:a', 'aac', '-b:a', '192k'];
  const used = await encodeVideo(
    input,
    'auto',
    { crf: 18 },
    (args) =>
      runMedia('ffmpeg', assembleArgs(list, clips, overlays, tracks, out, args, audioCodec)),
    {
      codec: firstCodec,
      intermediate: true,
      // The edit graph (fit, fades, overlays) runs on the CPU: the frames come to system memory.
      steps: [{ cpu: 'null' }],
    },
  );

  const made = await probeMedia(out);
  const previewing = makePreview(input, out, made, input.outDir);
  const limits = socialThresholds(input.settings);
  const frame = 1 / list.fps;
  const expected = round3(timeline.duration);
  const { stderr } = await runMedia('ffmpeg', [
    '-hide_banner',
    '-nostats',
    '-i',
    out,
    '-map',
    '0:v:0',
    '-vf',
    `blackdetect=d=${limits.black_min_s}:pix_th=${limits.black_pixel_threshold}`,
    '-f',
    'null',
    '-',
  ]);
  const gaps = blackGaps(
    parseBlackdetect(stderr),
    await contentBlack(list, clips, limits),
    Math.max(frame, limits.black_min_s),
  );
  const audioSpan = await streamDuration(out, 'a:0');
  const video = made.video;
  const checks: ToolCheckResult[] = [
    {
      name: 'duration',
      metric: 's',
      value: round3(made.duration_s),
      threshold: expected,
      verdict: Math.abs(made.duration_s - expected) <= frame + 0.001 ? 'pass' : 'fail',
      evidence: `the edit list's timeline is ${expected} s (clips less their transition overlaps); within one frame`,
    },
    video === undefined
      ? notRun('size', 'no video stream')
      : {
          name: 'size',
          metric: 'pixels',
          value: `${video.width}x${video.height}`,
          threshold: `${list.size.width}x${list.size.height}`,
          verdict:
            video.width === list.size.width && video.height === list.size.height ? 'pass' : 'fail',
        },
    video === undefined
      ? notRun('fps', 'no video stream')
      : {
          name: 'fps',
          metric: 'fps',
          value: round3(video.fps),
          threshold: list.fps,
          verdict: Math.abs(video.fps - list.fps) < 0.01 ? 'pass' : 'fail',
        },
    {
      name: 'black_gaps',
      metric: 's',
      value: round3(gaps.reduce((sum, gap) => sum + gap.end - gap.start, 0)),
      threshold: 0,
      verdict: gaps.length === 0 ? 'pass' : 'fail',
      evidence:
        gaps.length === 0
          ? 'no black stretch that a source, a still, a title card or a dip does not explain'
          : `black the edit made at ${gaps.map((gap) => `${round3(gap.start)}–${round3(gap.end)} s`).join(', ')}`,
    },
    audioSpan === undefined
      ? { name: 'audio', verdict: 'fail', evidence: 'no sound stream in the version' }
      : {
          name: 'audio',
          metric: 's',
          value: round3(audioSpan),
          threshold: expected,
          verdict: Math.abs(audioSpan - expected) <= frame + 0.05 ? 'pass' : 'fail',
          evidence: `one ${made.audio?.codec ?? 'sound'} stream from the first to the last frame (silence where a clip has no sound)`,
        },
  ];
  const preview = await previewing;
  return {
    file: out,
    ...(preview === undefined ? {} : { preview }),
    checks,
    parents: parents.map((record) => record.id),
    version: deliverable,
    settings: {
      duration_s: expected,
      clips: list.clips.length,
      timeline: timelineSettings(list, timeline),
      ...encoderSettings(used),
    },
  };
};

/**
 * The clips of an edit list on the version's timeline, for the studio page's edit track: start
 * and end in seconds, the kind, a short label (the title, the clip's label, or the source asset
 * and its in and out), and the transition into the clip.
 */
function timelineSettings(
  list: EditList,
  timeline: ReturnType<typeof editTimeline>,
): Record<string, unknown>[] {
  return list.clips.map((clip, at) => {
    const placed = timeline.clips[at];
    const kind = 'title' in clip ? 'title' : 'in' in clip ? 'video' : 'image';
    const label =
      clip.label ??
      ('title' in clip
        ? clip.title
        : 'in' in clip
          ? `${clip.asset} ${clip.in}–${clip.out} s`
          : clip.asset);
    return {
      start: round3(placed?.start ?? 0),
      end: round3(placed?.end ?? 0),
      kind,
      label,
      transition: placed?.transition.type ?? 'cut',
    };
  });
}

/**
 * The duration in seconds of one stream of a file (`a:0`, `v:0`), or undefined when it has none.
 */
async function streamDuration(file: string, stream: string): Promise<number | undefined> {
  const { stdout } = await runMedia('ffprobe', [
    '-v',
    'error',
    '-select_streams',
    stream,
    '-show_entries',
    'stream=duration',
    '-of',
    'csv=p=0',
    file,
  ]);
  const value = Number(stdout.trim());
  return stdout.trim() === '' || !Number.isFinite(value) ? undefined : value;
}
