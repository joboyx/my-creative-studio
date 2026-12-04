import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { readAssets } from '../core/log.js';
import type { AssetRecord, AssetType } from '../core/schema/asset.js';
import {
  type ToolCheckResult,
  ToolFailure,
  type ToolRun,
  type ToolRunInput,
} from '../core/tools/contract.js';
import { type C2paOutcome, c2paNotices, labelC2pa } from './c2pa.js';
import { deliveryPreflight, freeTarget } from './delivery-rules.js';
import { type EncoderUsed, encodeVideo, encoderChoice, encoderSettings } from './encode.js';
import { type MediaInfo, probeMedia, runMedia } from './ffmpeg.js';
import { round3 } from './measure.js';
import { needsCredit, rightsLog, rightsMarkdown } from './rights-log.js';
import { cueProblems, cuesFrom, parseSubtitles, toSrt, toVtt } from './subtitles.js';

/**
 * The kinds of file `deliver.file` delivers, with the `deliver/` folder each goes to.
 */
export const FILE_KINDS = {
  video: 'master',
  audio: 'audio',
  image: 'images',
  subtitles: 'subtitles',
  archive: 'archive',
  rights: 'rights',
} as const;

/**
 * A kind of delivered file.
 */
export type FileKind = keyof typeof FILE_KINDS;

/**
 * The asset type of each kind of delivered file.
 */
const KIND_TYPE: Record<FileKind, AssetType> = {
  video: 'video',
  audio: 'audio',
  image: 'image',
  subtitles: 'text',
  archive: 'other',
  rights: 'text',
};

/**
 * What one kind makes: the file in the output folder, its two checks, and what to record.
 */
interface Made {
  file: string;
  decodes: ToolCheckResult;
  spec: ToolCheckResult;
  settings?: Record<string, unknown>;
  parents?: AssetRecord[];
}

function needSource(input: ToolRunInput, kind: FileKind): { record: AssetRecord; file: string } {
  const source = input.assets['source'];
  if (source === undefined) {
    throw new ToolFailure(
      `--kind ${kind} needs --source`,
      'pass the asset_id of the file to deliver',
    );
  }
  return source;
}

function needType(record: AssetRecord, types: readonly string[], kind: FileKind): void {
  if (!types.includes(record.type)) {
    throw new ToolFailure(
      `--kind ${kind} needs a ${types.join(' or ')} source; ${record.id} is ${record.type}`,
      'pass the asset_id of the file to deliver',
    );
  }
}

/**
 * Decodes a whole media file once (`ffmpeg -v error … -f null`); any decode error fails.
 */
async function decodeCheck(file: string, what: string): Promise<ToolCheckResult> {
  try {
    await runMedia('ffmpeg', ['-v', 'error', '-xerror', '-i', file, '-f', 'null', '-']);
    return {
      name: 'decodes',
      verdict: 'pass',
      evidence: `ffmpeg decodes the whole ${what} with no error`,
    };
  } catch (error) {
    return {
      name: 'decodes',
      verdict: 'fail',
      evidence: error instanceof Error ? error.message : String(error),
    };
  }
}

function sameLength(made: MediaInfo, source: MediaInfo, frame: number): boolean {
  return Math.abs(made.duration_s - source.duration_s) <= frame + 0.001;
}

async function deliverVideo(input: ToolRunInput, out: string): Promise<Made> {
  const source = needSource(input, 'video');
  needType(source.record, ['video'], 'video');
  const info = await probeMedia(source.file);
  if (info.video === undefined)
    throw new ToolFailure('the source has no video stream', 'pass a video asset');
  const encode = String(input.values['encode']);
  if (encode !== 'copy' && encode !== 'h264') {
    throw new ToolFailure(`--encode ${encode} is not copy or h264`, 'use --encode copy|h264');
  }
  const choice = encoderChoice(input);
  let file: string;
  let used: EncoderUsed | undefined;
  if (encode === 'copy') {
    file = `${out}${extname(source.file).toLowerCase()}`;
    copyFileSync(source.file, file);
  } else {
    file = `${out}.mp4`;
    used = await encodeVideo(
      input,
      choice,
      { crf: 18 },
      (args) =>
        runMedia('ffmpeg', [
          ...['-v', 'error', '-y', ...args.input, ...args.decode, '-i', source.file],
          ...['-map', '0:v:0', '-map', '0:a:0?', '-vf', args.chain, ...args.output],
          ...['-c:a', 'aac', '-b:a', '256k', '-map_metadata', '-1', '-movflags', '+faststart'],
          file,
        ]),
      {
        codec: info.video.codec,
        rotated: info.video.rotation !== undefined,
        // No filter: the frames go from the decoder to the encoder, on the GPU when they can.
        steps: [{ cpu: 'null', gpu: 'null' }],
      },
    );
  }
  const made = await probeMedia(file);
  const frame = 1 / info.video.fps;
  const size = made.video === undefined ? 'none' : `${made.video.width}x${made.video.height}`;
  const wanted = `${info.video.width}x${info.video.height}`;
  const codecOk = encode === 'copy' || made.video?.codec === 'h264';
  const ok = sameLength(made, info, frame) && size === wanted && codecOk;
  return {
    file,
    decodes: await decodeCheck(file, 'video'),
    spec: {
      name: 'spec',
      value: `${size} ${made.video?.codec ?? ''} ${round3(made.duration_s)} s`,
      threshold: `${wanted}${encode === 'h264' ? ' h264' : ''} ${round3(info.duration_s)} s`,
      verdict: ok ? 'pass' : 'fail',
      evidence:
        used === undefined
          ? 'a copy of the source: its size and length, within one frame'
          : `encoded with ${used.name}${used.fallback === undefined ? '' : ` (${used.fallback})`}: the source's size and length, within one frame`,
    },
    settings: { encode, ...(used === undefined ? {} : encoderSettings(used)) },
  };
}

async function deliverAudio(input: ToolRunInput, out: string): Promise<Made> {
  const source = needSource(input, 'audio');
  needType(source.record, ['audio'], 'audio');
  const info = await probeMedia(source.file);
  if (info.audio === undefined)
    throw new ToolFailure('the source has no sound', 'pass an audio asset');
  const file = `${out}${extname(source.file).toLowerCase()}`;
  copyFileSync(source.file, file);
  const made = await probeMedia(file);
  const ok = made.audio !== undefined && Math.abs(made.duration_s - info.duration_s) <= 0.05;
  return {
    file,
    decodes: await decodeCheck(file, 'audio file'),
    spec: {
      name: 'spec',
      value: `${made.audio?.codec ?? 'no sound'} ${made.audio?.sample_rate ?? ''} Hz ${round3(made.duration_s)} s`,
      verdict: ok ? 'pass' : 'fail',
      evidence: 'a copy of the source master: its codec, rate and length',
    },
  };
}

/**
 * The image formats a delivered image may have: what browsers and platforms show.
 */
const IMAGE_FORMATS = new Set(['png', 'mjpeg', 'webp', 'av1', 'gif']);

async function deliverImage(input: ToolRunInput, out: string): Promise<Made> {
  const source = needSource(input, 'image');
  needType(source.record, ['image'], 'image');
  const file = `${out}${extname(source.file).toLowerCase()}`;
  copyFileSync(source.file, file);
  let made: MediaInfo | undefined;
  try {
    made = await probeMedia(file);
  } catch {
    // ffprobe cannot read it: the decodes check below fails with that reason.
    made = undefined;
  }
  const picture = made?.video;
  return {
    file,
    decodes:
      picture === undefined
        ? { name: 'decodes', verdict: 'fail', evidence: 'ffprobe reads no picture in the file' }
        : { name: 'decodes', verdict: 'pass', value: picture.codec },
    spec: {
      name: 'spec',
      value: picture === undefined ? 'none' : `${picture.width}x${picture.height} ${picture.codec}`,
      verdict:
        picture !== undefined && IMAGE_FORMATS.has(picture.codec) && picture.width > 0
          ? 'pass'
          : 'fail',
      evidence: `a PNG, JPEG, WebP, AVIF or GIF image: ${[...IMAGE_FORMATS].join(', ')}`,
    },
  };
}

async function deliverSubtitles(input: ToolRunInput, out: string): Promise<Made> {
  const source = needSource(input, 'subtitles');
  needType(source.record, ['text'], 'subtitles');
  const format = String(input.values['format']);
  if (format !== 'srt' && format !== 'vtt') {
    throw new ToolFailure(`--format ${format} is not srt or vtt`, 'use --format srt|vtt');
  }
  const cues = cuesFrom(JSON.parse(readFileSync(source.file, 'utf8')));
  const file = `${out}.${format}`;
  writeFileSync(file, format === 'srt' ? toSrt(cues) : toVtt(cues));
  const video = input.assets['video'];
  const duration = video === undefined ? undefined : (await probeMedia(video.file)).duration_s;
  let read: ReturnType<typeof parseSubtitles> | undefined;
  let error = '';
  try {
    read = parseSubtitles(readFileSync(file, 'utf8'));
  } catch (caught) {
    error = caught instanceof Error ? caught.message : String(caught);
  }
  const problems = read === undefined ? [] : cueProblems(read, duration);
  return {
    file,
    decodes:
      read === undefined
        ? { name: 'decodes', verdict: 'fail', evidence: error }
        : {
            name: 'decodes',
            verdict: 'pass',
            value: read.length,
            evidence: `${read.length} cues read back from the ${format} file`,
          },
    spec: {
      name: 'spec',
      metric: 'problems',
      value: problems.length,
      threshold: 0,
      verdict: read !== undefined && problems.length === 0 ? 'pass' : 'fail',
      evidence:
        problems.length === 0
          ? `cues in order, none overlapping, each with text${duration === undefined ? '' : `, all within the ${round3(duration)} s video`}`
          : problems.join('; '),
    },
    ...(video === undefined ? {} : { parents: [video.record] }),
    settings: { format, cues: cues.length },
  };
}

/**
 * The entries of a zip file, from its central directory; throws when it has none to read.
 */
export function zipEntries(bytes: Buffer): string[] {
  const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end === -1 || end + 22 > bytes.length) throw new Error('no zip end record');
  const count = bytes.readUInt16LE(end + 10);
  let at = bytes.readUInt32LE(end + 16);
  const names: string[] = [];
  for (let index = 0; index < count; index++) {
    if (bytes.readUInt32LE(at) !== 0x02014b50)
      throw new Error(`entry ${index + 1} is not a central directory record`);
    const nameLength = bytes.readUInt16LE(at + 28);
    const extra = bytes.readUInt16LE(at + 30);
    const comment = bytes.readUInt16LE(at + 32);
    names.push(bytes.subarray(at + 46, at + 46 + nameLength).toString('utf8'));
    at += 46 + nameLength + extra + comment;
  }
  return names;
}

async function deliverArchive(input: ToolRunInput, out: string): Promise<Made> {
  const source = needSource(input, 'archive');
  if (extname(source.file).toLowerCase() !== '.zip') {
    throw new ToolFailure(
      '--kind archive needs a .zip source',
      'zip the project files, add the zip with mycs asset add, and deliver that',
    );
  }
  const file = `${out}.zip`;
  copyFileSync(source.file, file);
  let names: string[] | undefined;
  let error = '';
  try {
    names = zipEntries(readFileSync(file));
  } catch (caught) {
    error = caught instanceof Error ? caught.message : String(caught);
  }
  const unsafe = (names ?? []).filter(
    (name) => name.startsWith('/') || name.split(/[\\/]/).includes('..'),
  );
  return {
    file,
    decodes:
      names === undefined
        ? { name: 'decodes', verdict: 'fail', evidence: error }
        : {
            name: 'decodes',
            verdict: 'pass',
            value: names.length,
            evidence: `${names.length} entries in the zip directory`,
          },
    spec: {
      name: 'spec',
      value: names?.length ?? 0,
      verdict: names !== undefined && names.length > 0 && unsafe.length === 0 ? 'pass' : 'fail',
      evidence:
        unsafe.length === 0
          ? 'at least one entry, none with an absolute path or ..'
          : `entries that would unpack outside the folder: ${unsafe.join(', ')}`,
    },
  };
}

function deliverRights(
  input: ToolRunInput,
  state: Parameters<typeof rightsLog>[1],
  out: string,
): Made {
  const log = rightsLog(input.projectDir, state);
  const file = `${out}.md`;
  writeFileSync(file, rightsMarkdown(input.run, log));
  const unknown = log.rows.filter(({ asset }) => asset.rights.licence === 'unknown');
  const uncredited = log.rows.filter(
    ({ asset }) => needsCredit(asset.rights.licence) && asset.rights.attribution === undefined,
  );
  const records = new Map(readAssets(input.projectDir).map((record) => [record.id, record]));
  const parents = state.deliveries.flatMap((delivery) => {
    const record = records.get(delivery.asset);
    return record === undefined ? [] : [record];
  });
  return {
    file,
    decodes: {
      name: 'decodes',
      value: log.delivered.length,
      verdict: log.delivered.length > 0 ? 'pass' : 'fail',
      evidence:
        log.delivered.length > 0
          ? `${log.delivered.length} delivered ${log.delivered.length === 1 ? 'file' : 'files'} and ${log.rows.length} media ${log.rows.length === 1 ? 'source' : 'sources'} listed`
          : 'nothing is delivered yet: deliver the files first, then the rights log',
    },
    spec: {
      name: 'spec',
      metric: 'sources',
      value: unknown.length + uncredited.length,
      threshold: 0,
      verdict: unknown.length + uncredited.length === 0 ? 'pass' : 'fail',
      evidence: [
        unknown.length === 0
          ? 'every source has a licence'
          : `no licence: ${unknown.map(({ asset }) => asset.id).join(', ')}`,
        uncredited.length === 0
          ? 'every CC BY source has a credit line'
          : `CC BY with no credit line: ${uncredited.map(({ asset }) => asset.id).join(', ')}`,
      ].join('; '),
    },
    parents,
    settings: { sources: log.rows.length, delivered: log.delivered.length },
  };
}

/**
 * `deliver.file`: delivers a file that has no platform preset to `deliver/<folder>/<deliverable>`
 * under the same rules as `deliver.platform` (refused with `delivery_blocked` or `final_missing`
 * before any work; a delivered file is never replaced; the file goes to `deliver/` only when its
 * checks pass). Kinds: `video` (a master: a copy, or H.264 with `--encode h264`, in hardware when
 * present), `audio` (a master, copied), `image`, `subtitles` (SRT or VTT from a caption plan or a
 * transcript), `archive` (a zip), and `rights` (the rights log of the run's delivered files, as
 * Markdown). Video, audio and image files get a C2PA label when `c2patool` is installed; the
 * outcome or the reason it was skipped is recorded as `c2pa`. Checks: `decodes` (the file opens
 * as its kind, read back as a player would) and `spec` (the kind's spec, in its evidence).
 */
export const deliverFile: ToolRun = async (given) => {
  const kind = String(given.values['kind']) as FileKind;
  const folder = FILE_KINDS[kind];
  if (folder === undefined) {
    throw new ToolFailure(
      `--kind ${kind} is not a kind`,
      `use --kind ${Object.keys(FILE_KINDS).join('|')}`,
    );
  }
  const source = given.assets['source'];
  /*
   * The asset whose own checks must not block: the file that ships as it is, or for subtitles the
   * video they go with. A transcript's checks (how much of its source has speech) say nothing
   * about the subtitles; their own checks below do.
   */
  const ships = kind === 'subtitles' ? given.assets['video'] : source;
  const preflight = deliveryPreflight(given, ships?.record.id);
  if ('refused' in preflight) return preflight;
  // From here on, every input file is the checked private copy, never the project file.
  const input = preflight.input;
  const deliverable = String(input.values['deliverable']);
  const out = join(input.outDir, deliverable);
  freeTarget(input.projectDir, folder, deliverable, '');
  const made =
    kind === 'video'
      ? await deliverVideo(input, out)
      : kind === 'audio'
        ? await deliverAudio(input, out)
        : kind === 'image'
          ? await deliverImage(input, out)
          : kind === 'subtitles'
            ? await deliverSubtitles(input, out)
            : kind === 'archive'
              ? await deliverArchive(input, out)
              : deliverRights(input, preflight.state, out);
  freeTarget(input.projectDir, folder, deliverable, extname(made.file));
  let file = made.file;
  let c2pa: C2paOutcome | undefined;
  if ((kind === 'video' || kind === 'audio' || kind === 'image') && source !== undefined) {
    const label = await labelC2pa(
      made.file,
      input.outDir,
      deliverable,
      source.record.rights,
      input.settings.c2pa_signing,
    );
    file = label.file;
    c2pa = label.c2pa;
  }
  return {
    file,
    type: KIND_TYPE[kind],
    checks: [made.decodes, made.spec],
    ...c2paNotices(c2pa),
    settings: {
      kind,
      // A copy and the text kinds encode nothing; this replaces the --encoder input's value.
      encoder: 'none',
      ...made.settings,
      ...(c2pa === undefined ? {} : { c2pa }),
    },
    ...(made.parents === undefined ? {} : { parents: made.parents.map((record) => record.id) }),
    deliver: { platform: folder, deliverable },
  };
};
