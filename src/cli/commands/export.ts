import {
  constants,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type Command, Option } from 'commander';
import { fcpxmlText } from '../../core/export/fcpxml.js';
import { otioText } from '../../core/export/otio.js';
import {
  type ExportCaption,
  type ExportClip,
  type ExportMarker,
  type ExportMedia,
  type ExportTimeline,
  type PlacedTimeline,
  formatReports,
  placeTimeline,
} from '../../core/export/timeline.js';
import { readAssets } from '../../core/log.js';
import type { RunState } from '../../core/run-state.js';
import type { AssetRecord } from '../../core/schema/asset.js';
import { type EditList, editTimeline } from '../../core/schema/edit-list.js';
import { assetFile } from '../../core/tools/assets.js';
import type { ToolCheckResult } from '../../core/tools/contract.js';
import { probeMedia } from '../../tools/ffmpeg.js';
import { round3 } from '../../tools/measure.js';
import { cuesFrom, parseSubtitles, toSrt } from '../../tools/subtitles.js';
import { fcpxmlDtdCheck, timelineReadChecks } from '../../tools/timeline-check.js';
import { drawTitleCard } from '../../tools/title-card.js';
import { readEditList } from '../../tools/video-assemble.js';
import { runContext, runState } from '../context.js';
import { example } from '../help.js';
import { CliError, parsePositive, printJson } from '../output.js';

/**
 * The tool whose versions keep their edit list as a parent.
 */
const ASSEMBLE_TOOL = 'video.assemble';

/**
 * The delivery folder of `deliver.file --kind subtitles`.
 */
const SUBTITLES_FOLDER = 'subtitles';

interface ExportOptions {
  list?: string;
  deliverable?: string;
  number?: number;
  selects?: boolean;
  captions?: string;
  format: 'all' | 'otio' | 'fcpxml';
  bundle?: boolean;
  out?: string;
}

/**
 * One asset on the timeline and where its time maps to the timeline's, so a note pinned to it
 * lands on the right frame: the stretch `in_s` to `in_s + length_s` of the asset plays from
 * `start_s` of the timeline.
 */
interface Placement {
  asset: string;
  start_s: number;
  in_s: number;
  length_s: number;
}

/**
 * What the export is made from, as the command resolved it.
 */
interface Source {
  name: string;
  report: Record<string, unknown>;
  deliverable?: string;
  build: (media: MediaBook) => Promise<{ timeline: ExportTimeline; placements: Placement[] }>;
}

/**
 * Collects the media of the timeline: reads each asset's facts once, and copies it into the
 * bundle when the export is a bundle.
 */
class MediaBook {
  readonly items: ExportMedia[] = [];

  constructor(
    private readonly projectDir: string,
    private readonly dir: string,
    private readonly bundle: boolean,
    private readonly records: Map<string, AssetRecord>,
  ) {}

  record(id: string, what: string): AssetRecord {
    const record = this.records.get(id);
    if (record === undefined) {
      throw new CliError(
        `${what} names ${id}, which is not an asset of this project`,
        'use an asset_id that mycs status --json lists',
      );
    }
    return record;
  }

  private reference(file: string, name: string): string {
    if (!this.bundle) return pathToFileURL(file).href;
    const target = join(this.dir, 'media', name);
    mkdirSync(dirname(target), { recursive: true });
    if (resolve(file) !== resolve(target)) copyFileSync(file, target, constants.COPYFILE_FICLONE);
    return `media/${encodeURIComponent(name)}`;
  }

  /**
   * Returns the media entry of an asset, reading its facts with ffprobe the first time.
   */
  async asset(id: string, what: string): Promise<ExportMedia> {
    const known = this.items.find((item) => item.key === id);
    if (known !== undefined) return known;
    const record = this.record(id, what);
    if (record.type !== 'video' && record.type !== 'image' && record.type !== 'audio') {
      throw new CliError(
        `${what} names ${id}, which is ${record.type}`,
        'a timeline holds video, image and audio assets only',
      );
    }
    const file = assetFile(this.projectDir, record);
    const info = await probeMedia(file);
    const name = basename(record.path);
    const media: ExportMedia = {
      key: id,
      name,
      url: this.reference(file, name),
      kind: record.type,
      duration_s: record.type === 'image' ? null : round3(info.duration_s),
      width: info.video?.width ?? null,
      height: info.video?.height ?? null,
      fps: record.type === 'video' && info.video !== undefined ? info.video.fps : null,
      audio: record.type !== 'image' && info.audio !== undefined,
    };
    this.items.push(media);
    return media;
  }

  /**
   * Draws a title card as a PNG in `media/` and returns its media entry.
   */
  title(key: string, png: Buffer, width: number, height: number): ExportMedia {
    const name = `${key}.png`;
    const file = join(this.dir, 'media', name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, png);
    const media: ExportMedia = {
      key,
      name,
      url: this.bundle ? `media/${name}` : pathToFileURL(file).href,
      kind: 'image',
      duration_s: null,
      width,
      height,
      fps: null,
      audio: false,
    };
    this.items.push(media);
    return media;
  }
}

/**
 * The timeline of an edit list: its clips, overlays and sound tracks, with each title card
 * drawn as a still.
 */
async function fromEditList(
  list: EditList,
  name: string,
  media: MediaBook,
): Promise<{ timeline: ExportTimeline; placements: Placement[] }> {
  let placed: ReturnType<typeof editTimeline>;
  try {
    placed = editTimeline(list);
  } catch (error) {
    throw new CliError(
      `the edit list has no valid timeline: ${(error as Error).message}`,
      'fix the clip lengths and transitions in the edit list',
    );
  }
  const clips: ExportClip[] = [];
  const placements: Placement[] = [];
  for (const [index, clip] of list.clips.entries()) {
    const what = `clip ${index + 1}`;
    const transition = clip.transition ?? { type: 'cut' as const, duration: 0 };
    const start_s = placed.clips[index]?.start ?? 0;
    if ('title' in clip) {
      const key = `title-${index + 1}`;
      media.title(
        key,
        drawTitleCard(clip, list.size.width, list.size.height),
        list.size.width,
        list.size.height,
      );
      clips.push({
        media: key,
        name: clip.label ?? clip.title,
        kind: 'title',
        in_s: 0,
        length_s: clip.duration,
        transition,
        level_db: clip.level_db,
        title: {
          title: clip.title,
          ...(clip.subtitle === undefined ? {} : { subtitle: clip.subtitle }),
          background: clip.background,
          color: clip.color,
        },
      });
      continue;
    }
    const item = await media.asset(clip.asset, what);
    const video = 'in' in clip;
    const in_s = video ? clip.in : 0;
    const length_s = video ? clip.out - clip.in : clip.duration;
    clips.push({
      media: clip.asset,
      name: clip.label ?? item.name,
      kind: video ? 'video' : 'image',
      in_s,
      length_s,
      transition,
      level_db: clip.level_db,
    });
    placements.push({ asset: clip.asset, start_s, in_s, length_s });
  }
  const overlays = [];
  for (const [index, overlay] of list.overlays.entries()) {
    await media.asset(overlay.asset, `overlay ${index + 1}`);
    overlays.push({
      media: overlay.asset,
      start_s: overlay.start,
      end_s: overlay.end,
      fade_s: overlay.fade,
      ...(overlay.box === undefined ? {} : { box: overlay.box }),
    });
  }
  const tracks = [];
  for (const [index, track] of list.tracks.entries()) {
    const item = await media.asset(track.asset, `track ${index + 1}`);
    tracks.push({
      media: track.asset,
      name: track.label ?? item.name,
      start_s: track.start,
      in_s: track.in,
      length_s: track.out === undefined ? null : track.out - track.in,
      level_db: track.level_db,
      fade_in_s: track.fade_in,
      fade_out_s: track.fade_out,
    });
  }
  const timeline: ExportTimeline = {
    name,
    fps: list.fps,
    width: list.size.width,
    height: list.size.height,
    fit: list.fit,
    media: media.items,
    clips,
    overlays,
    tracks,
    markers: [],
    captions: [],
  };
  return { timeline, placements };
}

/**
 * A timeline of whole video files back to back with cuts: one version, or the selects of a run.
 */
async function fromFiles(
  assets: readonly { id: string; label: string }[],
  name: string,
  media: MediaBook,
): Promise<{ timeline: ExportTimeline; placements: Placement[] }> {
  const clips: ExportClip[] = [];
  const placements: Placement[] = [];
  let start_s = 0;
  for (const { id, label } of assets) {
    const item = await media.asset(id, label);
    if (item.kind !== 'video' || item.duration_s === null || !(item.duration_s > 0)) {
      throw new CliError(
        `${label} (${id}) is not a video with a length`,
        'export a deliverable or picked takes that are videos',
      );
    }
    clips.push({
      media: id,
      name: label,
      kind: 'video',
      in_s: 0,
      length_s: item.duration_s,
      transition: { type: 'cut', duration: 0 },
      level_db: 0,
    });
    placements.push({ asset: id, start_s, in_s: 0, length_s: item.duration_s });
    start_s += item.duration_s;
  }
  const first = media.items.find((item) => item.key === assets[0]?.id);
  const fps =
    first?.fps !== null && first?.fps !== undefined && Number.isFinite(first.fps) ? first.fps : 30;
  const timeline: ExportTimeline = {
    name,
    fps,
    width: first?.width ?? 1920,
    height: first?.height ?? 1080,
    fit: 'contain',
    media: media.items,
    clips,
    overlays: [],
    tracks: [],
    markers: [],
    captions: [],
  };
  return { timeline, placements };
}

/**
 * The parent of a `video.assemble` version that is its edit list.
 */
function editListOf(
  version: AssetRecord,
  media: MediaBook,
  projectDir: string,
): { id: string; list: EditList } | undefined {
  if (version.made.tool !== ASSEMBLE_TOOL) return undefined;
  for (const parent of version.parents) {
    const record = media.record(parent, `version ${version.id}`);
    if (record.type !== 'text') continue;
    return { id: parent, list: readEditList(join(projectDir, record.path)) };
  }
  return undefined;
}

function resolveSource(
  options: ExportOptions,
  state: RunState,
  media: MediaBook,
  projectDir: string,
): Source {
  const picked = [
    options.list,
    options.deliverable,
    options.selects === true ? true : undefined,
  ].filter((value) => value !== undefined);
  const deliverables = Object.keys(state.versions);
  if (picked.length !== 1) {
    throw new CliError(
      'name what to export: --list <asset_id>, --deliverable <name> or --selects',
      deliverables.length === 0
        ? 'the run has no versions yet: pass the edit list asset with --list'
        : `deliverables of this run: ${deliverables.join(', ')}`,
    );
  }
  if (options.number !== undefined && options.deliverable === undefined) {
    throw new CliError('--number needs --deliverable', 'add --deliverable <name>');
  }
  if (options.list !== undefined) {
    const record = media.record(options.list, '--list');
    const list = readEditList(join(projectDir, record.path));
    return {
      name: 'edit-list',
      report: { kind: 'list', list: record.id },
      build: (book) => fromEditList(list, 'edit-list', book),
    };
  }
  if (options.deliverable !== undefined) {
    const deliverable = options.deliverable;
    const versions = state.versions[deliverable] ?? [];
    const entry =
      options.number === undefined
        ? versions.at(-1)
        : versions.find((item) => item.version === options.number);
    if (entry === undefined) {
      throw new CliError(
        versions.length === 0
          ? `the run has no deliverable ${deliverable}`
          : `${deliverable} has no version ${String(options.number)}`,
        versions.length === 0
          ? `deliverables of this run: ${deliverables.join(', ') || 'none'}`
          : `versions of ${deliverable}: ${versions.map((item) => item.version).join(', ')}`,
      );
    }
    const name = `${deliverable}-v${entry.version}`;
    const version = media.record(entry.asset, `${deliverable} v${entry.version}`);
    const edit = editListOf(version, media, projectDir);
    return {
      name,
      deliverable,
      report: {
        kind: edit === undefined ? 'version' : 'edit',
        deliverable,
        version: entry.version,
        asset: entry.asset,
        ...(edit === undefined ? {} : { list: edit.id }),
      },
      build: async (book) => {
        const built =
          edit === undefined
            ? await fromFiles(
                [{ id: entry.asset, label: `${deliverable} v${entry.version}` }],
                name,
                book,
              )
            : await fromEditList(edit.list, name, book);
        // A note on the rendered version is at the version's own time, which is the timeline's.
        if (edit !== undefined) {
          const length_s = editTimeline(edit.list).duration;
          built.placements.unshift({ asset: entry.asset, start_s: 0, in_s: 0, length_s });
        }
        return built;
      },
    };
  }
  const chosen: { id: string; label: string }[] = [];
  for (const [deliverable, versions] of Object.entries(state.versions)) {
    const latest = [...versions].reverse().find((item) => state.assets[item.asset] !== 'rejected');
    if (latest !== undefined)
      chosen.push({ id: latest.asset, label: `${deliverable} v${latest.version}` });
  }
  for (const id of state.picked) {
    if (state.assets[id] === 'rejected' || chosen.some((item) => item.id === id)) continue;
    if (media.record(id, 'a picked asset').type === 'video') chosen.push({ id, label: id });
  }
  if (chosen.length === 0) {
    throw new CliError(
      'the run has no versions or picked video takes to export',
      'make a version or pick a take first, or export an edit list with --list',
    );
  }
  return {
    name: 'selects',
    report: { kind: 'selects', assets: chosen.map((item) => item.id) },
    build: (book) => fromFiles(chosen, 'selects', book),
  };
}

/**
 * The review notes of the run as markers: a note pinned to an asset on the timeline (the
 * rendered version, or a source a clip plays) lands where that moment plays. A note on an asset
 * that is not on the timeline, or at a moment no clip plays, is skipped.
 */
function noteMarkers(
  state: RunState,
  placements: readonly Placement[],
): { markers: ExportMarker[]; skipped: number } {
  const markers: ExportMarker[] = [];
  let skipped = 0;
  for (const note of Object.values(state.notes)) {
    const at = placements
      .filter((place) => place.asset === note.asset)
      .map((place) => {
        const time = note.atS ?? place.in_s;
        return time >= place.in_s - 0.001 && time <= place.in_s + place.length_s + 0.001
          ? place.start_s + (time - place.in_s)
          : undefined;
      })
      .find((time) => time !== undefined);
    if (at === undefined) {
      skipped += 1;
      continue;
    }
    markers.push({
      at_s: at,
      length_s:
        note.atS !== undefined && note.endS !== undefined ? Math.max(0, note.endS - note.atS) : 0,
      name: note.text,
      comment: note.answers
        .map(
          (answer) =>
            `${answer.by}: ${answer.text}${answer.addressedIn === undefined ? '' : ` (addressed in v${answer.addressedIn})`}`,
        )
        .join('\n'),
      done: note.addressedIn !== undefined,
      note: note.note,
    });
  }
  markers.sort((a, b) => a.at_s - b.at_s);
  return { markers, skipped };
}

/**
 * The caption cues: from `--captions`, else from the latest delivered subtitles of the
 * deliverable, else none.
 */
function captionsOf(
  options: ExportOptions,
  source: Source,
  state: RunState,
  media: MediaBook,
  projectDir: string,
): { asset?: string; cues: ExportCaption[] } {
  const delivered = state.deliveries.findLast(
    (entry) => entry.platform === SUBTITLES_FOLDER && entry.deliverable === source.deliverable,
  );
  const id = options.captions ?? delivered?.asset;
  if (id === undefined) return { cues: [] };
  const record = media.record(id, '--captions');
  const text = readFileSync(join(projectDir, record.path), 'utf8');
  const cues =
    extname(record.path).toLowerCase() === '.json'
      ? cuesFrom(JSON.parse(text))
      : parseSubtitles(text);
  return {
    asset: id,
    cues: cues.map((cue) => ({ start_s: cue.start, end_s: cue.end, text: cue.text })),
  };
}

/**
 * Registers `mycs export`: the edit as OpenTimelineIO and FCPXML files for a desktop editor.
 */
export function register(program: Command): void {
  const command = program
    .command('export')
    .description(
      'Export an edit as OpenTimelineIO (.otio) and FCPXML (.fcpxml) for a desktop editor, read the files back and check them; prints {"dir","files","checks","formats"}',
    )
    .option('--list <asset_id>', 'an edit list asset (the input of video.assemble)')
    .option(
      '--deliverable <name>',
      'the latest version of a deliverable: its edit list when video.assemble made it, else the version file',
    )
    .option(
      '--number <n>',
      'with --deliverable: this version number instead of the latest',
      parsePositive,
    )
    .option(
      '--selects',
      'the latest version of each deliverable, then the picked video takes, back to back',
    )
    .option(
      '--captions <asset_id>',
      'an SRT, VTT or caption JSON asset for the caption lane (default: the delivered subtitles of the deliverable)',
    )
    .addOption(
      new Option('--format <format>', 'which files to write')
        .choices(['all', 'otio', 'fcpxml'])
        .default('all'),
    )
    .option(
      '--bundle',
      'copy the media into <dir>/media/ and point at it with relative paths, so the folder can move to another computer',
    )
    .option('--out <dir>', 'the folder to write (default: work/export/<name> in the project)')
    .action(async (options: ExportOptions, self: Command) => {
      const context = runContext(self);
      const state = runState(context);
      const records = new Map(readAssets(context.projectDir).map((record) => [record.id, record]));
      const probe = new MediaBook(context.projectDir, '', false, records);
      const source = resolveSource(options, state, probe, context.projectDir);
      const dir = resolve(context.projectDir, options.out ?? join('work', 'export', source.name));
      mkdirSync(dir, { recursive: true });
      const media = new MediaBook(context.projectDir, dir, options.bundle === true, records);
      const { timeline, placements } = await source.build(media);
      const notes = noteMarkers(state, placements);
      timeline.markers = notes.markers;
      const captions = captionsOf(options, source, state, media, context.projectDir);
      timeline.captions = captions.cues;

      let placed: PlacedTimeline;
      try {
        placed = placeTimeline(timeline);
      } catch (error) {
        throw new CliError(
          `the timeline cannot be exported: ${(error as Error).message}`,
          'make each clip longer than the transitions around it',
        );
      }
      const files: { otio?: string; fcpxml?: string; srt?: string } = {};
      if (options.format !== 'fcpxml') {
        files.otio = join(dir, `${source.name}.otio`);
        writeFileSync(files.otio, otioText(placed));
      }
      if (options.format !== 'otio') {
        files.fcpxml = join(dir, `${source.name}.fcpxml`);
        writeFileSync(files.fcpxml, fcpxmlText(placed));
      }
      if (captions.cues.length > 0) {
        files.srt = join(dir, `${source.name}.srt`);
        writeFileSync(
          files.srt,
          toSrt(
            captions.cues.map((cue) => ({ start: cue.start_s, end: cue.end_s, text: cue.text })),
          ),
        );
      }

      const scratch = mkdtempSync(join(tmpdir(), 'mycs-export-'));
      let checks: ToolCheckResult[];
      try {
        checks = [
          ...(files.fcpxml === undefined ? [] : [await fcpxmlDtdCheck(files.fcpxml)]),
          ...(await timelineReadChecks(
            {
              ...(files.otio === undefined ? {} : { otio: files.otio }),
              ...(files.fcpxml === undefined ? {} : { fcpxml: files.fcpxml }),
            },
            join(scratch, 'summary.json'),
            {
              duration_s: placed.totalF / timeline.fps,
              clips: placed.clips.length,
              markers: placed.markers.length,
              frame_s: 1 / timeline.fps,
            },
          )),
        ];
      } finally {
        rmSync(scratch, { recursive: true, force: true });
      }
      const failed = checks.filter((check) => check.verdict === 'fail');
      if (failed.length > 0) {
        throw new CliError(
          `the exported files did not pass their checks: ${failed.map((check) => `${check.name} (${check.evidence ?? 'fail'})`).join('; ')}`,
          `the files are in ${dir}; this is a bug in mycs export: report it with the files`,
        );
      }
      const reports = formatReports(placed);
      printJson({
        run: context.run,
        source: source.report,
        dir,
        files,
        bundle: options.bundle === true,
        media: media.items.length,
        duration_s: round3(placed.totalF / timeline.fps),
        fps: timeline.fps,
        size: `${timeline.width}x${timeline.height}`,
        clips: placed.clips.length,
        transitions: placed.clips.filter((clip) => clip.transitionF > 0).length,
        tracks: placed.tracks.length,
        overlays: placed.overlays.length,
        markers: placed.markers.length,
        notes_skipped: notes.skipped,
        captions: placed.captions.length,
        ...(captions.asset === undefined ? {} : { captions_from: captions.asset }),
        checks,
        formats: {
          otio: { ...reports.otio, ...(files.otio === undefined ? { written: false } : {}) },
          fcpxml: { ...reports.fcpxml, ...(files.fcpxml === undefined ? { written: false } : {}) },
        },
      });
    });
  example(
    command,
    'mycs export --deliverable cut-16x9',
    'mycs export --deliverable cut-16x9 --bundle --out handoff/cut-16x9',
    'mycs export --selects --format fcpxml',
  );
}
