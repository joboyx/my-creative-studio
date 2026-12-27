// Adapted from OpenMontage tools/video/stock_sources/nasa.py, wikimedia.py, pexels.py and
// pixabay_video.py (AGPL-3.0); modified: a licence record (licence, author, page, credit line)
// per result, one result shape for every archive, and the downloads picked by the studio tool.
import { z } from 'zod';
import { resolveKeys } from '../../core/keys.js';
import { rememberSecret } from '../../core/secrets.js';
import { join } from 'node:path';
import { SETTINGS_FILE } from '../../core/settings/load.js';
import { ToolFailure } from '../../core/tools/contract.js';

/**
 * The archives `source.search` reads. `nasa` and `wikimedia` need no key; `pexels` and `pixabay`
 * are searched only when their key is set (the environment, then `keys_command`).
 */
export const ARCHIVES = ['nasa', 'wikimedia', 'pexels', 'pixabay'] as const;

/**
 * An archive.
 */
export type Archive = (typeof ARCHIVES)[number];

/**
 * The catalogues `source.search` reads for sound effects, meme clips and music, through
 * `python/sounds.py`. None needs a key.
 */
export const SOUND_ARCHIVES = [
  'dankmachine',
  'soupup-greenscreen',
  'soupup-sfx',
  'sfxmint',
  'incompetech',
] as const;

/**
 * A catalogue of sounds, memes or music.
 */
export type SoundArchive = (typeof SOUND_ARCHIVES)[number];

/**
 * The kinds the sound catalogues hold: sound effects, green screen meme clips and music.
 */
export const SOUND_KINDS = ['sfx', 'meme', 'music'] as const;

/**
 * A kind of the sound catalogues.
 */
export type SoundKind = (typeof SOUND_KINDS)[number];

/**
 * The key variable of each archive that needs one.
 */
export const ARCHIVE_KEY_ENV: Partial<Record<Archive, string>> = {
  pexels: 'PEXELS_API_KEY',
  pixabay: 'PIXABAY_API_KEY',
};

/**
 * The base URL of each archive API and file host. The test bundle points them at a local fake
 * server; the CLI users run never changes them.
 */
export const ARCHIVE_URLS: Record<Archive, string> = {
  nasa: 'https://images-api.nasa.gov',
  wikimedia: 'https://commons.wikimedia.org',
  pexels: 'https://api.pexels.com',
  pixabay: 'https://pixabay.com',
};

/**
 * How long one archive request may take, in milliseconds.
 */
export const ARCHIVE_TIMEOUT_MS = { request: 30_000, download: 600_000 };

/**
 * The User-Agent of archive requests: Wikimedia asks every client to name itself.
 */
export const USER_AGENT = 'my-creative-studio (open-source creative studio CLI)';

/**
 * One search result with its licence record: what the asset is, where its page is, how to get
 * the file, and the licence, author and credit line the rights log prints.
 */
export const sourceResult = z.object({
  archive: z.enum([...ARCHIVES, ...SOUND_ARCHIVES]),
  id: z.string().min(1),
  kind: z.enum(['video', 'image', ...SOUND_KINDS]),
  title: z.string(),
  page_url: z.string().url(),
  // The file to download, or the archive's list of renditions to pick it from (NASA).
  download_url: z.string().url().optional(),
  manifest_url: z.string().url().optional(),
  preview_url: z.string().url().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  duration_s: z.number().optional(),
  licence: z.string().min(1),
  licence_url: z.string().url().optional(),
  author: z.string().optional(),
  attribution: z.string().min(1),
  // Sounds, memes and music only: what it is, how often it was played worldwide, the green to key
  // out, and the user's own advice when the item is on their shelf.
  about: z.string().optional(),
  plays: z.number().optional(),
  key_color: z
    .string()
    .regex(/^0x[0-9a-f]{6}$/i)
    .optional(),
  on_shelf: z.boolean().optional(),
  use_when: z.string().optional(),
  avoid_when: z.string().optional(),
});

/**
 * A search result.
 */
export type SourceResult = z.infer<typeof sourceResult>;

/**
 * What `source.search` writes: the query, the kind, the archives asked and skipped (with the
 * reason), and the results: in archive order, or best first for sounds, memes and music, whose
 * search also has `notes` (a source that is down, what was left out).
 */
export const searchFile = z.object({
  query: z.string(),
  kind: z.enum(['video', 'image', 'any', ...SOUND_KINDS]),
  archives: z.array(z.enum([...ARCHIVES, ...SOUND_ARCHIVES])),
  skipped: z.array(z.object({ archive: z.enum(ARCHIVES), reason: z.string() })),
  notes: z.array(z.string()).optional(),
  results: z.array(sourceResult),
});

/**
 * A search file.
 */
export type SearchFile = z.infer<typeof searchFile>;

/**
 * What one archive search asks.
 */
export interface SearchRequest {
  query: string;
  kind: 'video' | 'image' | 'any';
  limit: number;
  key?: string;
}

/**
 * Gets JSON from an archive, or throws a ToolFailure that names the archive and the status.
 */
export async function getJson(
  archive: SourceResult['archive'],
  url: string,
  headers: Record<string, string> = {},
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, ...headers },
      signal: AbortSignal.timeout(ARCHIVE_TIMEOUT_MS.request),
    });
  } catch (error) {
    throw new ToolFailure(
      `${archive} did not answer: ${error instanceof Error ? error.message : String(error)}`,
      'check the network connection and try again',
    );
  }
  if (!response.ok) {
    throw new ToolFailure(
      `${archive} answered ${response.status} ${response.statusText}`,
      response.status === 401 || response.status === 403
        ? `check the ${archive} key`
        : 'try again later, or search another archive with --archive',
    );
  }
  return response.json();
}

// The text of an HTML fragment (Wikimedia's Artist and Credit fields are HTML).
function plainText(html: string | undefined): string | undefined {
  if (html === undefined) return undefined;
  const text = html
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
  return text === '' ? undefined : text;
}

const nasaSearch = z.object({
  collection: z.object({
    items: z.array(
      z.object({
        href: z.string().url(),
        data: z
          .array(
            z.object({
              nasa_id: z.string(),
              title: z.string().default(''),
              media_type: z.string(),
              center: z.string().optional(),
              photographer: z.string().optional(),
              secondary_creator: z.string().optional(),
            }),
          )
          .min(1),
        links: z.array(z.object({ href: z.string(), rel: z.string().optional() })).optional(),
      }),
    ),
  }),
});

/**
 * The licence of NASA media: NASA's own media are generally not under copyright in the United
 * States; logos and identifiable people need permission, and third-party material (a photographer
 * outside NASA) can carry its own terms.
 */
export const NASA_LICENCE = {
  licence: 'NASA-media-guidelines',
  licence_url: 'https://www.nasa.gov/nasa-brand-center/images-and-media/',
};

/**
 * Searches the NASA Image and Video Library (no key).
 */
export async function searchNasa(request: SearchRequest): Promise<SourceResult[]> {
  const types = request.kind === 'any' ? ['video', 'image'] : [request.kind];
  const params = new URLSearchParams({ q: request.query, page_size: String(request.limit) });
  for (const type of types) params.append('media_type', type);
  const parsed = nasaSearch.parse(await getJson('nasa', `${ARCHIVE_URLS.nasa}/search?${params}`));
  return parsed.collection.items.slice(0, request.limit).flatMap((item) => {
    const data = item.data[0];
    if (data === undefined || (data.media_type !== 'video' && data.media_type !== 'image'))
      return [];
    const author = data.photographer ?? data.secondary_creator ?? data.center;
    // NASA's credit form: NASA/<centre>/<photographer>, or the photographer's own NASA credit.
    const credit = data.photographer?.startsWith('NASA')
      ? [data.photographer]
      : ['NASA', data.center, data.photographer].filter((part) => part !== undefined);
    const preview = item.links?.find((link) => link.rel === 'preview')?.href;
    return [
      {
        archive: 'nasa' as const,
        id: data.nasa_id,
        kind: data.media_type,
        title: data.title,
        page_url: `https://images.nasa.gov/details/${encodeURIComponent(data.nasa_id)}`,
        manifest_url: item.href,
        ...(preview === undefined ? {} : { preview_url: encodeURI(preview) }),
        ...NASA_LICENCE,
        ...(author === undefined ? {} : { author }),
        attribution: `"${data.title}", ${credit.join('/')}, NASA Image and Video Library`,
      },
    ];
  });
}

/**
 * Picks the file to download from a NASA rendition list: for video an MP4, large then medium,
 * then the original, then small; for an image a JPEG or PNG, large then the original, then
 * medium.
 */
export function pickNasaRendition(
  urls: readonly string[],
  kind: 'video' | 'image',
): string | undefined {
  const types = kind === 'video' ? ['.mp4'] : ['.jpg', '.jpeg', '.png'];
  const order =
    kind === 'video' ? ['large', 'medium', 'orig', 'small'] : ['large', 'orig', 'medium'];
  const files = urls.filter((url) => types.some((type) => url.toLowerCase().endsWith(type)));
  for (const tag of order) {
    const found = files.find((url) => url.toLowerCase().includes(`~${tag}.`));
    if (found !== undefined) return encodeURI(decodeURI(found));
  }
  return files[0] === undefined ? undefined : encodeURI(decodeURI(files[0]));
}

const wikimediaSearch = z.object({
  query: z
    .object({
      pages: z.record(
        z.string(),
        z.object({
          title: z.string(),
          imageinfo: z
            .array(
              z.object({
                url: z.string().url(),
                descriptionurl: z.string().url(),
                thumburl: z.string().url().optional(),
                mediatype: z.string().optional(),
                width: z.number().optional(),
                height: z.number().optional(),
                duration: z.number().optional(),
                extmetadata: z.record(z.string(), z.object({ value: z.unknown() })).optional(),
              }),
            )
            .optional(),
        }),
      ),
    })
    .optional(),
});

/**
 * Searches Wikimedia Commons files (no key): videos are `filetype:video`, images
 * `filetype:bitmap`. The licence, author and credit come from the file's metadata.
 */
export async function searchWikimedia(request: SearchRequest): Promise<SourceResult[]> {
  const filetype =
    request.kind === 'video' ? 'filetype:video' : request.kind === 'image' ? 'filetype:bitmap' : '';
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    generator: 'search',
    gsrsearch: `${request.query} ${filetype}`.trim(),
    gsrnamespace: '6',
    gsrlimit: String(request.limit),
    prop: 'imageinfo',
    iiprop: 'url|size|mediatype|extmetadata',
    iiextmetadatafilter: 'LicenseShortName|LicenseUrl|Artist|Credit|AttributionRequired|ObjectName',
    iiurlwidth: '640',
  });
  const parsed = wikimediaSearch.parse(
    await getJson('wikimedia', `${ARCHIVE_URLS.wikimedia}/w/api.php?${params}`),
  );
  return Object.values(parsed.query?.pages ?? {}).flatMap((page) => {
    const info = page.imageinfo?.[0];
    if (info === undefined) return [];
    const kind =
      info.mediatype === 'VIDEO' ? 'video' : info.mediatype === 'BITMAP' ? 'image' : undefined;
    if (kind === undefined) return [];
    const meta = (key: string) => {
      const value = info.extmetadata?.[key]?.value;
      return typeof value === 'string' ? plainText(value) : undefined;
    };
    const licence = meta('LicenseShortName') ?? 'unknown';
    const licenceUrl = meta('LicenseUrl');
    const author = meta('Artist');
    const title = meta('ObjectName') ?? page.title.replace(/^File:/, '');
    const by = author === undefined ? '' : ` by ${author}`;
    const terms = licenceUrl === undefined ? licence : `${licence} (${licenceUrl})`;
    return [
      {
        archive: 'wikimedia' as const,
        id: page.title,
        kind,
        title,
        page_url: info.descriptionurl,
        download_url: info.url,
        ...(info.thumburl === undefined ? {} : { preview_url: info.thumburl }),
        ...(info.width === undefined ? {} : { width: info.width }),
        ...(info.height === undefined ? {} : { height: info.height }),
        ...(info.duration === undefined ? {} : { duration_s: info.duration }),
        licence,
        ...(licenceUrl === undefined || !URL.canParse(licenceUrl)
          ? {}
          : { licence_url: licenceUrl }),
        ...(author === undefined ? {} : { author }),
        attribution: `"${title}"${by}, ${terms}, via Wikimedia Commons`,
      },
    ];
  });
}

const pexelsVideos = z.object({
  videos: z.array(
    z.object({
      id: z.number(),
      url: z.string().url(),
      width: z.number(),
      height: z.number(),
      duration: z.number(),
      image: z.string().url().optional(),
      user: z.object({ name: z.string() }),
      video_files: z.array(
        z.object({ link: z.string().url(), width: z.number().nullable(), file_type: z.string() }),
      ),
    }),
  ),
});

const pexelsPhotos = z.object({
  photos: z.array(
    z.object({
      id: z.number(),
      url: z.string().url(),
      width: z.number(),
      height: z.number(),
      alt: z.string().optional(),
      photographer: z.string(),
      src: z.object({ original: z.string().url(), medium: z.string().url().optional() }),
    }),
  ),
});

/**
 * The licence of Pexels media.
 */
export const PEXELS_LICENCE = {
  licence: 'Pexels-License',
  licence_url: 'https://www.pexels.com/license/',
};

/**
 * Searches Pexels (needs `PEXELS_API_KEY`): the largest MP4 rendition up to 1920 wide, or the
 * original photo.
 */
export async function searchPexels(request: SearchRequest): Promise<SourceResult[]> {
  const key = request.key ?? '';
  const results: SourceResult[] = [];
  const params = new URLSearchParams({ query: request.query, per_page: String(request.limit) });
  if (request.kind !== 'image') {
    const parsed = pexelsVideos.parse(
      await getJson('pexels', `${ARCHIVE_URLS.pexels}/videos/search?${params}`, {
        Authorization: key,
      }),
    );
    for (const video of parsed.videos) {
      const file = video.video_files
        .filter((item) => item.file_type === 'video/mp4' && (item.width ?? 0) <= 1920)
        .sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0];
      if (file === undefined) continue;
      results.push({
        archive: 'pexels',
        id: String(video.id),
        kind: 'video',
        title: `Pexels video ${video.id}`,
        page_url: video.url,
        download_url: file.link,
        ...(video.image === undefined ? {} : { preview_url: video.image }),
        width: video.width,
        height: video.height,
        duration_s: video.duration,
        ...PEXELS_LICENCE,
        author: video.user.name,
        attribution: `Video by ${video.user.name} on Pexels`,
      });
    }
  }
  if (request.kind !== 'video') {
    const parsed = pexelsPhotos.parse(
      await getJson('pexels', `${ARCHIVE_URLS.pexels}/v1/search?${params}`, { Authorization: key }),
    );
    for (const photo of parsed.photos) {
      results.push({
        archive: 'pexels',
        id: String(photo.id),
        kind: 'image',
        title: photo.alt ?? `Pexels photo ${photo.id}`,
        page_url: photo.url,
        download_url: photo.src.original,
        ...(photo.src.medium === undefined ? {} : { preview_url: photo.src.medium }),
        width: photo.width,
        height: photo.height,
        ...PEXELS_LICENCE,
        author: photo.photographer,
        attribution: `Photo by ${photo.photographer} on Pexels`,
      });
    }
  }
  return results.slice(0, request.limit);
}

const pixabayVideos = z.object({
  hits: z.array(
    z.object({
      id: z.number(),
      pageURL: z.string().url(),
      tags: z.string().default(''),
      duration: z.number().optional(),
      user: z.string(),
      videos: z.record(
        z.string(),
        z.object({
          url: z.string(),
          width: z.number(),
          height: z.number(),
          thumbnail: z.string().optional(),
        }),
      ),
    }),
  ),
});

const pixabayImages = z.object({
  hits: z.array(
    z.object({
      id: z.number(),
      pageURL: z.string().url(),
      tags: z.string().default(''),
      user: z.string(),
      largeImageURL: z.string().url(),
      webformatURL: z.string().url().optional(),
      imageWidth: z.number().optional(),
      imageHeight: z.number().optional(),
    }),
  ),
});

/**
 * The licence of Pixabay media.
 */
export const PIXABAY_LICENCE = {
  licence: 'Pixabay-Content-License',
  licence_url: 'https://pixabay.com/service/license-summary/',
};

/**
 * Searches Pixabay (needs `PIXABAY_API_KEY`): the large video rendition, or the large image.
 */
export async function searchPixabay(request: SearchRequest): Promise<SourceResult[]> {
  const results: SourceResult[] = [];
  const params = new URLSearchParams({
    key: request.key ?? '',
    q: request.query,
    per_page: String(Math.max(3, request.limit)),
  });
  if (request.kind !== 'image') {
    const parsed = pixabayVideos.parse(
      await getJson('pixabay', `${ARCHIVE_URLS.pixabay}/api/videos/?${params}`),
    );
    for (const hit of parsed.hits) {
      const file = hit.videos['large'] ?? hit.videos['medium'];
      if (file === undefined || !URL.canParse(file.url)) continue;
      results.push({
        archive: 'pixabay',
        id: String(hit.id),
        kind: 'video',
        title: hit.tags === '' ? `Pixabay video ${hit.id}` : hit.tags,
        page_url: hit.pageURL,
        download_url: file.url,
        width: file.width,
        height: file.height,
        ...(hit.duration === undefined ? {} : { duration_s: hit.duration }),
        ...PIXABAY_LICENCE,
        author: hit.user,
        attribution: `Video by ${hit.user} on Pixabay`,
      });
    }
  }
  if (request.kind !== 'video') {
    const parsed = pixabayImages.parse(
      await getJson('pixabay', `${ARCHIVE_URLS.pixabay}/api/?${params}`),
    );
    for (const hit of parsed.hits) {
      results.push({
        archive: 'pixabay',
        id: String(hit.id),
        kind: 'image',
        title: hit.tags === '' ? `Pixabay image ${hit.id}` : hit.tags,
        page_url: hit.pageURL,
        download_url: hit.largeImageURL,
        ...(hit.webformatURL === undefined ? {} : { preview_url: hit.webformatURL }),
        ...(hit.imageWidth === undefined ? {} : { width: hit.imageWidth }),
        ...(hit.imageHeight === undefined ? {} : { height: hit.imageHeight }),
        ...PIXABAY_LICENCE,
        author: hit.user,
        attribution: `Image by ${hit.user} on Pixabay`,
      });
    }
  }
  return results.slice(0, request.limit);
}

/**
 * The search of each archive.
 */
export const ARCHIVE_SEARCH: Record<Archive, (request: SearchRequest) => Promise<SourceResult[]>> =
  {
    nasa: searchNasa,
    wikimedia: searchWikimedia,
    pexels: searchPexels,
    pixabay: searchPixabay,
  };

/**
 * Looks up the keys of the archives that need one (the environment, then `keys_command` of the
 * home settings); a key found is never printed or logged.
 */
export function archiveKeys(
  archives: readonly Archive[],
  sources: { keysCommand?: string | undefined; home: string },
): Partial<Record<Archive, string>> {
  const names = archives.flatMap((archive) => {
    const name = ARCHIVE_KEY_ENV[archive];
    return name === undefined ? [] : [name];
  });
  if (names.length === 0) return {};
  const { keys } = resolveKeys(names, {
    env: process.env,
    keysCommand: sources.keysCommand,
    home: sources.home,
    settingsFile: join(sources.home, SETTINGS_FILE),
  });
  const found: Partial<Record<Archive, string>> = {};
  for (const archive of archives) {
    const name = ARCHIVE_KEY_ENV[archive];
    const key = name === undefined ? undefined : keys[name];
    if (key !== undefined) {
      rememberSecret(key);
      found[archive] = key;
    }
  }
  return found;
}
