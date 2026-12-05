import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, sep } from 'node:path';
import { readRightsRecords } from '../../tools/rights-log.js';
import { readEvents } from '../log.js';
import { CSP, FRAME_CSP_BODY, metaCsp } from '../page-csp.js';
import type { StudioEvent } from '../schema/event.js';
import { assetChanged, playedFileHash, privateCopy } from '../tools/assets.js';
import { framePath } from './frame-path.js';
import { type RunJson, type SnapshotMedia, buildRunJson } from './run-json.js';
import type { Sink, SinkBody } from './sink.js';
import { type TermMatch, findPrivateTerm } from './terms.js';

/**
 * The meta tag name that tells the page it is a snapshot. Its content is `internals=on` or
 * `internals=off`.
 */
export const SNAPSHOT_META = 'mycs-snapshot';

/**
 * The text a snapshot page shows when its scripts cannot run, for example when it is opened as a
 * file: browsers do not run a page's module scripts from a file.
 */
export const NO_SERVER_TEXT =
  'This snapshot opens from a web address: its share link, or mycs share quick --tunnel none in the project folder.';

/**
 * What `prepareSnapshot` needs.
 */
export interface SnapshotOptions {
  /**
   * The project folder.
   */
  projectDir: string;
  /**
   * The studio home folder; its path is taken out of the texts with the internals.
   */
  home: string;
  /**
   * The folder of the built studio page (`dist/viewer`).
   */
  viewerDir: string;
  /**
   * The run to show.
   */
  run: string;
  /**
   * Keep prompts, costs and local file paths.
   */
  internals: boolean;
  /**
   * Ship the files of the sources too (default false: a source is often large).
   */
  includeSources?: boolean;
  /**
   * The page layout of each workflow, by name.
   */
  workflows: Record<string, { layout?: string }>;
  /**
   * The studio version.
   */
  version: string;
  /**
   * The time of the snapshot (default now), as an ISO time.
   */
  at?: string;
}

/**
 * A snapshot in memory, ready to check and to write: every text file it holds and the media files
 * it copies from the project.
 */
export interface PreparedSnapshot {
  /**
   * The run.json content.
   */
  json: RunJson;
  /**
   * The run.json text.
   */
  runJson: string;
  /**
   * The html block frames: `frames/<run>/<block id>.html`.
   */
  frames: { path: string; text: string }[];
  /**
   * The media files whose source file exists, with its absolute path and the hash the run
   * recorded for it (`playedFileHash`; undefined for a legacy preview logged with no hash).
   */
  media: (SnapshotMedia & { file: string; expected: string | undefined })[];
  /**
   * The asset ids whose file is missing in the project: the page shows them without media.
   */
  missing: string[];
  /**
   * The page files: `index.html` and `assets/*`, rewritten to load from the snapshot folder.
   */
  viewer: { path: string; body: SinkBody }[];
}

function listFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort();
}

/**
 * The page's `index.html` for a snapshot: its files load from the folder it is in (a share can sit
 * under any path), the page CSP comes in a meta tag (a static host sends none), the page knows it
 * is a snapshot, links send no referrer and search engines do not index it.
 */
export function snapshotIndex(html: string, internals: boolean): string {
  const head = [
    `<meta http-equiv="Content-Security-Policy" content="${metaCsp(CSP)}">`,
    `<meta name="${SNAPSHOT_META}" content="internals=${internals ? 'on' : 'off'}">`,
    '<meta name="referrer" content="no-referrer">',
    '<meta name="robots" content="noindex">',
  ].join('\n    ');
  return (
    html
      // Every file the page names from the server root: the scripts, styles and icons.
      .replace(/="\/(?!\/)/g, '="./')
      // After the charset, which must come first.
      .replace(/<meta charset[^>]*>/i, (charset) => `${charset}\n    ${head}`)
      .replace('<div id="root"></div>', `<div id="root"><p>${NO_SERVER_TEXT}</p></div>`)
  );
}

/*
 * An html block as its own document: its own policy in a meta tag (the iframe sandbox gives it an
 * opaque origin), with no data sent out.
 */
function frameDocument(body: string): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${FRAME_CSP_BODY}">`;
  const head = /<head(\s[^>]*)?>/i.exec(body);
  if (head !== null) {
    const at = head.index + head[0].length;
    return `${body.slice(0, at)}${meta}${body.slice(at)}`;
  }
  return `<!doctype html><html><head><meta charset="utf-8">${meta}</head><body>${body}</body></html>`;
}

function htmlFrames(events: readonly StudioEvent[], run: string): { path: string; text: string }[] {
  const latest = new Map<string, string>();
  for (const event of events) {
    if (event.type !== 'doc.put') continue;
    const data = event.data as { block: string; id: string; body: unknown };
    if (data.block === 'html' && typeof data.body === 'string') latest.set(data.id, data.body);
  }
  return [...latest].map(([id, body]) => ({ path: framePath(run, id), text: frameDocument(body) }));
}

/**
 * Builds a snapshot of one run in memory: `run.json` (internals out unless asked), the html block
 * frames, the media list and the page files. Nothing is written.
 */
export function prepareSnapshot(options: SnapshotOptions): PreparedSnapshot {
  const events = readEvents(options.projectDir);
  // As the rights log reads them, so the snapshot's wrap report says what the rights log says.
  const assets = readRightsRecords(options.projectDir);
  const records = new Map(assets.map((record) => [record.id, record]));
  const { json, media } = buildRunJson({
    events,
    assets,
    run: options.run,
    projectName: basename(options.projectDir),
    internals: options.internals,
    includeSources: options.includeSources ?? false,
    localDirs: [options.projectDir, options.home],
    workflows: options.workflows,
    version: options.version,
    at: options.at ?? new Date().toISOString(),
  });
  const present = media
    .map((entry) => ({
      ...entry,
      file: join(options.projectDir, entry.source),
      expected: playedFileHash(events, records.get(entry.asset)!),
    }))
    .filter((entry) => existsSync(entry.file));
  const missing = media
    .filter((entry) => !present.some((item) => item.asset === entry.asset))
    .map((entry) => entry.asset);
  const viewer = listFiles(options.viewerDir).map((path): { path: string; body: SinkBody } => {
    const file = join(options.viewerDir, path);
    if (path === 'index.html') {
      return { path, body: { data: snapshotIndex(readFileSync(file, 'utf8'), options.internals) } };
    }
    if (path.endsWith('.css')) {
      // The fonts sit beside the stylesheet in assets/.
      return {
        path,
        body: { data: readFileSync(file, 'utf8').replaceAll('url(/assets/', 'url(./') },
      };
    }
    return { path, body: { file } };
  });
  return {
    json,
    runJson: `${JSON.stringify(json)}\n`,
    frames: htmlFrames(json.events, options.run),
    media: present,
    missing,
    viewer,
  };
}

/**
 * Checks every text of a prepared snapshot (run.json and the frames) for a private term.
 */
export function checkSnapshot(
  snapshot: PreparedSnapshot,
  terms: readonly string[],
): TermMatch | null {
  return findPrivateTerm(
    [
      { file: 'run.json', value: snapshot.json },
      ...snapshot.frames.map((frame) => ({ file: frame.path, value: frame.text })),
    ],
    terms,
  );
}

/**
 * What `publishSnapshot` did.
 */
export interface PublishResult {
  /**
   * The paths written, in order.
   */
  written: string[];
  /**
   * Every path the snapshot holds now.
   */
  paths: string[];
}

/**
 * A snapshot the studio refused while it wrote it, with the rule code (`asset_changed`) and the
 * message that names the unblock step. Nothing that names the refused file was written.
 */
export class SnapshotRefused extends Error {
  /**
   * Makes the refusal.
   */
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'SnapshotRefused';
  }
}

/**
 * Writes a prepared snapshot to a sink in an order that keeps the copy whole for a reader at any
 * moment: the files with content-named paths first (page assets, media), skipped when the sink has
 * them (`known` or `has`); then the frames, `index.html`, and `run.json` last, so a page never
 * reads a run.json that names a file not there yet.
 *
 * A snapshot shows only the bytes the run recorded, as the page server does: each media file is
 * copied once into a private temp folder, the copy must have the recorded hash, and the sink gets
 * the copy. A file changed on disk throws a SnapshotRefused (`asset_changed`) before `run.json` is
 * written, so the last good copy stays.
 */
export async function publishSnapshot(
  snapshot: PreparedSnapshot,
  sink: Sink,
  known: ReadonlySet<string> = new Set(),
): Promise<PublishResult> {
  const written: string[] = [];
  const fixed: { path: string; body: SinkBody; media?: PreparedSnapshot['media'][number] }[] = [
    ...snapshot.viewer.filter((file) => file.path !== 'index.html'),
    ...snapshot.media.map((entry) => ({
      path: entry.path,
      body: { file: entry.file } as SinkBody,
      media: entry,
    })),
  ];
  const seen = new Set<string>();
  let scratch: string | undefined;
  try {
    for (const { path, body, media } of fixed) {
      if (seen.has(path)) continue;
      seen.add(path);
      // A stylesheet is rewritten for the snapshot, but its name still names its content.
      if (known.has(path) || (await sink.has(path))) continue;
      // A legacy preview logged with no hash is shared unchecked, as the page server shows it.
      if (media?.expected === undefined) {
        await sink.put(path, body, 'immutable');
      } else {
        scratch ??= mkdtempSync(join(tmpdir(), 'mycs-share-'));
        const copy = privateCopy(media.file, scratch, media.asset);
        if (copy.hash !== media.expected) {
          const refusal = assetChanged(
            { id: media.asset, path: media.source },
            copy.hash,
            media.expected,
          );
          throw new SnapshotRefused(refusal.code, refusal.message);
        }
        await sink.put(path, { file: copy.file }, 'immutable');
        rmSync(copy.file, { force: true });
      }
      written.push(path);
    }
  } finally {
    if (scratch !== undefined) rmSync(scratch, { recursive: true, force: true });
  }
  const index = snapshot.viewer.find((file) => file.path === 'index.html');
  const last = [
    ...snapshot.frames.map((frame) => ({
      path: frame.path,
      body: { data: frame.text } as SinkBody,
    })),
    ...(index === undefined ? [] : [index]),
    { path: 'run.json', body: { data: snapshot.runJson } as SinkBody },
  ];
  for (const { path, body } of last) {
    await sink.put(path, body, 'mutable');
    written.push(path);
  }
  return { written, paths: [...seen, ...last.map((file) => file.path)] };
}
