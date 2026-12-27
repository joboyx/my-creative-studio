import { createWriteStream, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import {
  type ToolCheckResult,
  ToolFailure,
  type ToolRun,
  type ToolRunInput,
  type ToolRunOutput,
} from '../../core/tools/contract.js';
import { probeMedia } from '../ffmpeg.js';
import { numberValue } from '../inputs.js';
import { UNVERIFIED, needsCredit } from '../rights-log.js';
import {
  ARCHIVES,
  ARCHIVE_KEY_ENV,
  ARCHIVE_SEARCH,
  ARCHIVE_TIMEOUT_MS,
  type Archive,
  SOUND_ARCHIVES,
  SOUND_KINDS,
  type SoundKind,
  type SearchFile,
  type SourceResult,
  USER_AGENT,
  archiveKeys,
  getJson,
  pickNasaRendition,
  searchFile,
} from './archives.js';
import { type SoundsRunner, findSounds, measureSound, uvSounds } from './sounds.js';

/**
 * The most results one search keeps per archive.
 */
const MAX_LIMIT = 50;

/**
 * Reads `--archive`: `all`, or a comma-separated list of archive names.
 */
export function parseArchives(value: string): Archive[] {
  if (value === 'all') return [...ARCHIVES];
  const names = value.split(',').map((name) => name.trim());
  const unknown = names.filter((name) => !(ARCHIVES as readonly string[]).includes(name));
  if (unknown.length > 0 || names.length === 0) {
    throw new ToolFailure(
      `--archive ${value} names no archive (${unknown.join(', ')})`,
      `use --archive all, or a comma-separated list of: ${ARCHIVES.join(', ')}`,
    );
  }
  return names as Archive[];
}

function isSoundKind(kind: string): kind is SoundKind {
  return (SOUND_KINDS as readonly string[]).includes(kind);
}

/**
 * The search for a sound effect, a meme clip or music: the query says what happens in the moment.
 */
async function searchSounds(
  runner: SoundsRunner,
  input: ToolRunInput,
  request: { query: string; kind: SoundKind; limit: number },
): Promise<SearchFile> {
  const { query, kind, limit } = request;
  if (input.values['archive'] !== 'all') {
    throw new ToolFailure(
      `--archive does not go with --kind ${kind}`,
      `leave --archive out: every search for sounds, memes and music reads ${SOUND_ARCHIVES.join(', ')}`,
    );
  }
  const rights = String(input.values['rights']);
  if (rights !== 'cleared' && rights !== 'any') {
    throw new ToolFailure(`--rights ${rights} is not a choice`, 'use --rights cleared|any');
  }
  const job = input.values['job'];
  const { notes, results } = await findSounds(
    runner,
    {
      moment: query,
      kind,
      limit,
      region: String(input.values['region']),
      unverified: rights === 'any',
      ...(job === undefined ? {} : { job: String(job) }),
    },
    input.outDir,
  );
  return { query, kind, archives: [...SOUND_ARCHIVES], skipped: [], notes, results };
}

/**
 * Writes the results of a search as the file of the asset.
 */
function writeSearch(input: ToolRunInput, body: SearchFile): ToolRunOutput {
  const file = join(input.outDir, 'results.json');
  writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`);
  return {
    file,
    checks: [],
    settings: { results: body.results.length, skipped: body.skipped.length },
  };
}

/**
 * `source.search`: searches public archives for stock and archive footage or stills and writes
 * the results with a licence record each (JSON: `{query, kind, archives, skipped, results[]}`;
 * each result has its archive, id, kind, title, page, licence, licence URL, author and the credit
 * line). NASA and Wikimedia Commons need no key; Pexels and Pixabay are searched only when their
 * key is set, else listed under `skipped` with the reason. An archive that fails is skipped with
 * its error, so one slow archive does not lose the others. The kinds `sfx`, `meme` and `music`
 * read the sound catalogues instead (`findSounds`).
 */
export const makeSourceSearch =
  (runner: SoundsRunner): ToolRun =>
  async (input) => {
    const query = String(input.values['query']).trim();
    if (query === '')
      throw new ToolFailure('--query is empty', 'pass what to look for, such as "rocket launch"');
    const kind = String(input.values['kind']);
    if (kind !== 'video' && kind !== 'image' && kind !== 'any' && !isSoundKind(kind)) {
      throw new ToolFailure(
        `--kind ${kind} is not a kind`,
        `use --kind video|image|any|${SOUND_KINDS.join('|')}`,
      );
    }
    const limit = numberValue(input, 'limit');
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
      throw new ToolFailure(
        `--limit ${limit} is not 1 to ${MAX_LIMIT}`,
        `pass --limit 1 to ${MAX_LIMIT}`,
      );
    }
    if (isSoundKind(kind)) {
      return writeSearch(input, await searchSounds(runner, input, { query, kind, limit }));
    }
    const archives = parseArchives(String(input.values['archive']));
    const keys = archiveKeys(archives, {
      keysCommand: input.settings.keys_command,
      home: input.home,
    });
    const skipped: SearchFile['skipped'] = [];
    const results: SourceResult[] = [];
    for (const archive of archives) {
      const keyName = ARCHIVE_KEY_ENV[archive];
      const key = keys[archive];
      if (keyName !== undefined && key === undefined) {
        skipped.push({ archive, reason: `no key: set ${keyName} (or keys_command) to search it` });
        continue;
      }
      try {
        results.push(
          ...(await ARCHIVE_SEARCH[archive]({
            query,
            kind,
            limit,
            ...(key === undefined ? {} : { key }),
          })),
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        skipped.push({ archive, reason: `the search failed: ${message.split('\n')[0] ?? ''}` });
      }
    }
    return writeSearch(input, { query, kind, archives, skipped, results });
  };

/**
 * `source.search` with the shipped sound finder.
 */
export const sourceSearch: ToolRun = makeSourceSearch(uvSounds);

const nasaManifest = z.array(z.string());

/**
 * The URL of the file of a result: its download URL, or for NASA the rendition picked from its
 * list (`pickNasaRendition`).
 */
async function fileUrl(result: SourceResult): Promise<string> {
  if (result.download_url !== undefined) return result.download_url;
  // Only the picture archives list renditions; a sound always has its download URL.
  if (result.manifest_url === undefined || isSoundKind(result.kind)) {
    throw new ToolFailure(`result ${result.id} has no file to download`, 'pick another result');
  }
  const urls = nasaManifest.parse(await getJson(result.archive, result.manifest_url));
  const picked = pickNasaRendition(urls, result.kind);
  if (picked === undefined) {
    throw new ToolFailure(
      `${result.archive} lists no ${result.kind === 'video' ? 'MP4' : 'JPEG or PNG'} file for ${result.id}`,
      'pick another result',
    );
  }
  return picked;
}

/**
 * The media type of a downloaded file.
 */
type MediaType = 'video' | 'image' | 'audio';

/**
 * The media type a result of each kind downloads as.
 */
const MEDIA_TYPE: Record<SourceResult['kind'], MediaType> = {
  video: 'video',
  image: 'image',
  meme: 'video',
  sfx: 'audio',
  music: 'audio',
};

/**
 * The file name extension of a download: from the URL path, else from the content type.
 */
function extensionOf(url: string, contentType: string | null, type: MediaType): string {
  const path = new URL(url).pathname.toLowerCase();
  const match = /\.([a-z0-9]{2,4})$/.exec(path);
  if (match !== null) return match[1] ?? '';
  if (contentType?.includes('png') === true) return 'png';
  if (contentType?.includes('webm') === true) return 'webm';
  if (contentType?.includes('wav') === true) return 'wav';
  return { video: 'mp4', image: 'jpg', audio: 'mp3' }[type];
}

/**
 * Downloads `url` to a file in `dir` named `source.<ext>`; refuses a file over `maxMb` megabytes
 * (by its length header, and while it streams). Returns the path.
 */
async function download(url: string, dir: string, type: MediaType, maxMb: number): Promise<string> {
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(ARCHIVE_TIMEOUT_MS.download),
    });
  } catch (error) {
    throw new ToolFailure(
      `the download did not start: ${error instanceof Error ? error.message : String(error)}`,
      'check the network connection and try again',
    );
  }
  if (!response.ok || response.body === null) {
    throw new ToolFailure(
      `the download answered ${response.status}`,
      'try again later, or pick another result',
    );
  }
  const most = maxMb * 1_000_000;
  const length = Number(response.headers.get('content-length'));
  if (Number.isFinite(length) && length > most) {
    throw new ToolFailure(
      `the file is ${Math.round(length / 1_000_000)} MB, over --max-mb ${maxMb}`,
      'pass a larger --max-mb, or pick a smaller result',
    );
  }
  const file = join(dir, `source.${extensionOf(url, response.headers.get('content-type'), type)}`);
  let received = 0;
  const body = Readable.fromWeb(response.body as import('node:stream/web').ReadableStream);
  body.on('data', (chunk: Buffer) => {
    received += chunk.length;
    if (received > most)
      body.destroy(new ToolFailure(`the file is over --max-mb ${maxMb}`, 'pass a larger --max-mb'));
  });
  await pipeline(body, createWriteStream(file));
  return file;
}

/**
 * Reads the search results of a `source.search` asset.
 */
function readSearch(file: string): SearchFile {
  const parsed = searchFile.safeParse(JSON.parse(readFileSync(file, 'utf8')));
  if (!parsed.success) {
    throw new ToolFailure(
      '--search is not a source.search result',
      'pass the asset_id that mycs run source.search printed',
    );
  }
  return parsed.data;
}

/**
 * The `licence` check of a fetched file: its licence is known and it has a credit line. Not run
 * for a file whose source says that nobody verified its rights: there is no licence to check.
 */
export function licenceCheck(result: SourceResult): ToolCheckResult {
  if (result.licence === UNVERIFIED) {
    return {
      name: 'licence',
      value: result.licence,
      verdict: 'not_run',
      evidence: `nobody has verified the rights of ${result.page_url}`,
    };
  }
  const known = result.licence !== 'unknown';
  return {
    name: 'licence',
    value: result.licence,
    verdict: known && result.attribution !== '' ? 'pass' : 'fail',
    evidence: known
      ? `${result.licence}${result.licence_url === undefined ? '' : ` (${result.licence_url})`}; credit: ${result.attribution}`
      : `the archive gives no licence for ${result.page_url}: do not use it until the user finds one`,
  };
}

/**
 * The `decodes` check of a fetched file: ffprobe reads it as the media type its kind has.
 */
async function decodesCheck(file: string, type: MediaType, url: string): Promise<ToolCheckResult> {
  try {
    const { audio, video, duration_s } = await probeMedia(file);
    const ok =
      type === 'audio'
        ? audio !== undefined && duration_s > 0
        : video !== undefined && (type === 'image' || duration_s > 0);
    const sound = audio === undefined ? 'no sound' : `${audio.codec} ${audio.sample_rate} Hz`;
    const picture =
      video === undefined ? 'no picture' : `${video.codec} ${video.width}x${video.height}`;
    return {
      name: 'decodes',
      verdict: ok ? 'pass' : 'fail',
      value: type === 'audio' ? sound : picture,
      evidence: `${type === 'video' ? 'a' : 'an'} ${type} file from ${url}`,
    };
  } catch (error) {
    return {
      name: 'decodes',
      verdict: 'fail',
      evidence: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * What the agent must tell the user about the rights of a fetched sound, meme or music file.
 */
function rightsNotices(result: SourceResult): string[] {
  if (!isSoundKind(result.kind)) return [];
  if (result.licence === UNVERIFIED) {
    return [
      `nobody has verified the rights of "${result.title}" (${result.page_url}): a platform or the owner can claim or block a video that uses it`,
    ];
  }
  return needsCredit(result.licence)
    ? [`put this credit line in the description of the post: ${result.attribution}`]
    : [];
}

/**
 * Makes `source.get`: downloads result `pick` (1-based) of a `source.search` asset into the project as
 * a source, with the result's licence record as its rights (licence, author, page URL, credit
 * line), which the delivery rights log prints. The search asset is its parent. Checks:
 * `licence` (known, with a credit line) and `decodes` (ffprobe reads it as the kind the archive
 * named). A sound, a meme or music is also measured: the settings of its asset hold its loudness
 * and the second of its loudest hit, and for a meme the ffmpeg filter that keys out its green.
 */
export const makeSourceGet =
  (runner: SoundsRunner): ToolRun =>
  async (input) => {
    const search = input.assets['search'];
    if (search === undefined) throw new Error('the search input is required');
    const pick = numberValue(input, 'pick');
    const maxMb = numberValue(input, 'max_mb');
    const list = readSearch(search.file);
    const result = list.results[pick - 1];
    if (!Number.isInteger(pick) || result === undefined) {
      throw new ToolFailure(
        `--pick ${pick} is not a result of ${search.record.id} (it has ${list.results.length})`,
        `pass --pick 1 to ${list.results.length}`,
      );
    }
    const url = await fileUrl(result);
    const type = MEDIA_TYPE[result.kind];
    const file = await download(url, input.outDir, type, maxMb);
    const decodes = await decodesCheck(file, type, url);
    const facts =
      isSoundKind(result.kind) && decodes.verdict === 'pass'
        ? await measureSound(runner, file, input.outDir)
        : {};
    const notices = rightsNotices(result);
    return {
      file,
      type,
      checks: [licenceCheck(result), decodes],
      rights: {
        source: result.page_url,
        licence: result.licence,
        ai_made: false,
        people: [],
        ...(result.author === undefined ? {} : { author: result.author }),
        attribution: result.attribution,
      },
      settings: {
        archive: result.archive,
        id: result.id,
        title: result.title,
        url,
        ...facts,
        ...(result.key_color === undefined
          ? {}
          : { key_filter: `chromakey=${result.key_color}:0.22:0.08` }),
      },
      ...(notices.length === 0 ? {} : { notices }),
    };
  };

/**
 * `source.get` with the shipped sound finder.
 */
export const sourceGet: ToolRun = makeSourceGet(uvSounds);
