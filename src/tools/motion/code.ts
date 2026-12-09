import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { extname, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readAssets, readEvents } from '../../core/log.js';
import type { AssetRecord } from '../../core/schema/asset.js';
import { isKnownEvent } from '../../core/schema/event.js';
import { assetId } from '../../core/schema/ids.js';
import { ownWorkRights } from '../../core/tools/assets.js';
import { ToolFailure } from '../../core/tools/contract.js';
import { loadMotionPackage, motionPackageDir } from './cache.js';

/**
 * The file of a motion project that lists its compositions, relative to the project folder.
 */
export const COMPOSITIONS_FILE = 'src/compositions.tsx';

/**
 * The render entry of a motion project (`registerRoot`), relative to the project folder.
 */
export const RENDER_ENTRY = 'src/index.ts';

/**
 * What a composition of `compositions.tsx` declares, as the studio records it.
 */
export interface CompositionMeta {
  /**
   * The composition id.
   */
  id: string;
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
   * The length in frames.
   */
  duration_in_frames: number;
  /**
   * The composition's `defaultProps` ({} when it has none), which the props file is merged over.
   * Not recorded: the record keeps the assets they name as parents.
   */
  defaultProps: Record<string, unknown>;
}

/**
 * Resolves the `--code` input: a motion project folder (`mycs motion init` makes one) inside the
 * project's `work/` folder, with a `src/compositions.tsx`. Returns its absolute path and its path
 * relative to the project (with `/`), or throws a ToolFailure that names the fix.
 */
export function motionCode(projectDir: string, value: string): { dir: string; path: string } {
  const dir = resolve(projectDir, value);
  const work = join(projectDir, 'work');
  const inside =
    existsSync(dir) && existsSync(work) && realpathSync(dir).startsWith(realpathSync(work) + sep);
  if (!inside) {
    throw new ToolFailure(
      `--code ${value} is not a folder inside work/ of the project`,
      'make one with mycs motion init <name>, then pass --code work/motion/<name>',
    );
  }
  if (!existsSync(join(dir, COMPOSITIONS_FILE))) {
    throw new ToolFailure(
      `${value} has no ${COMPOSITIONS_FILE}`,
      'list the compositions there (mycs motion init <name> writes one to start from)',
    );
  }
  return { dir, path: relative(projectDir, dir).split(sep).join('/') };
}

/*
 * The files of a motion project that make what it renders: every file but dot folders and
 * node_modules, in path order.
 */
function sourceFiles(dir: string, base = dir): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => !entry.name.startsWith('.') && entry.name !== 'node_modules')
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return sourceFiles(path, base);
      return entry.isFile() ? [relative(base, path).split(sep).join('/')] : [];
    });
}

/*
 * The file types of pictures and sound. A font is not here: the code sets text with it.
 */
const MEDIA_FILE =
  /\.(png|jpe?g|gif|webp|avif|bmp|tiff?|svg|mp4|mov|m4v|webm|mkv|mp3|wav|m4a|aac|ogg|opus|flac)$/i;

/**
 * The rights of a motion asset when the props name no asset (`parents` is empty): the run's own
 * work, made from the motion project's code, when the project folder holds no picture or sound
 * file. A picture or sound file in the folder (an imported logo) is media the run has no licence
 * for, so the licence stays `unknown`, and a notice names the files and the fix. With parents the
 * runtime derives the rights from them, as for any tool.
 */
export function motionRights(
  code: { dir: string; path: string },
  parents: readonly string[],
): { rights?: AssetRecord['rights']; notices?: string[] } {
  if (parents.length > 0) return {};
  const media = sourceFiles(code.dir).filter((file) => MEDIA_FILE.test(file));
  if (media.length === 0) return { rights: ownWorkRights(code.path) };
  return {
    notices: [
      `${code.path} holds media files that are not assets of the run (${media.join(', ')}): the run has no licence for them, so the licence of this output is unknown and a rights log of a delivery made from it fails. Bring each file in with its licence (mycs asset add <file> --licence <id> --source <where>) and name it in the props by its asset path, then run the step again.`,
    ],
  };
}

/**
 * The SHA-256 of the source of a motion project (each file's path and bytes, in path order), as
 * `sha256:<hex>`, and how many files it read. Two versions with the same hash came from the same
 * code.
 */
export function sourceHash(dir: string): { hash: string; files: number } {
  const hash = createHash('sha256');
  const files = sourceFiles(dir);
  for (const file of files) {
    hash.update(`${file}\u0000${statSync(join(dir, file)).size}\u0000`);
    hash.update(readFileSync(join(dir, file)));
  }
  return { hash: `sha256:${hash.digest('hex')}`, files: files.length };
}

/**
 * Reads the `--props` input: a JSON file, relative to the project, that holds one object, the
 * input props of the composition. Undefined when no file is given: the composition's
 * `defaultProps` apply.
 */
export function readProps(
  projectDir: string,
  value: string | undefined,
): Record<string, unknown> | undefined {
  if (value === undefined || value === '') return undefined;
  const file = resolve(projectDir, value);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new ToolFailure(
      `--props ${value} is not a JSON file: ${(error as Error).message}`,
      'write the props as one JSON object in a file under work/, such as work/motion/<name>/props.json',
    );
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new ToolFailure(
      `--props ${value} does not hold one JSON object`,
      'write the props as one JSON object, such as {"title": "…"}',
    );
  }
  return parsed as Record<string, unknown>;
}

/**
 * Every string in a props value, at any depth of its arrays and objects.
 */
export function propStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(propStrings);
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(propStrings);
  return [];
}

/**
 * Whether a props string has the shape of an asset reference: an asset path
 * (`assets/<tool>/<asset id>.<ext>`), a version path (`renders/<deliverable>/v<N>.<ext>`) or a
 * bare asset id.
 */
export function assetShaped(text: string): boolean {
  return (
    text.startsWith('assets/') || text.startsWith('renders/') || assetId.safeParse(text).success
  );
}

/**
 * The assets that the props of a composition name, by asset id, in the order they first appear:
 * each string at any depth that is the path of an asset record (`assets/<tool>/<asset id>.<ext>`),
 * the path of a version (`renders/<deliverable>/v<N>.<ext>`) or a bare asset id. They become the
 * parents of the motion asset, so its rights come from them and the rights log can trace a
 * delivered render back to its sources. A string that has the shape of an asset path or id but
 * names no asset of the project throws a ToolFailure that names `where` the props come from
 * (such as `--props work/props.json`), since the render would load nothing there.
 */
export function propsAssets(
  projectDir: string,
  props: Record<string, unknown> | undefined,
  where: string,
): string[] {
  if (props === undefined) return [];
  const records = readAssets(projectDir);
  const byId = new Map(records.map((record) => [record.id, record]));
  const byPath = new Map(records.map((record) => [record.path, record.id]));
  for (const event of readEvents(projectDir)) {
    if (!isKnownEvent(event) || event.type !== 'version.add') continue;
    const { deliverable, version, asset } = event.data;
    const record = byId.get(asset);
    if (record === undefined) continue;
    byPath.set(`renders/${deliverable}/v${version}${extname(record.path)}`, asset);
  }
  const found = new Set<string>();
  for (const text of propStrings(props)) {
    const named = byPath.get(text) ?? (byId.has(text) ? text : undefined);
    if (named !== undefined) {
      found.add(named);
      continue;
    }
    if (assetShaped(text)) {
      throw new ToolFailure(
        `${where} names ${text}, which is not an asset of this project`,
        'name each media file by the path or asset_id of an asset record (mycs asset add <file> brings a file in, mycs run <tool> prints the path of what it made, a version is renders/<deliverable>/v<N>.<ext>)',
      );
    }
  }
  return [...found];
}

/**
 * The assets of the props a composition plays with (`played`: the props file over its default
 * props, top-level key by key, as Remotion merges them): those the props file `given` names (`propsAssets`), then those of
 * the props that come from the default props, so a file that plays from the defaults is a
 * parent of the output too. `where` names the props file for an error; a default prop that
 * names no asset fails as one of `composition`'s default props.
 */
export function playedAssets(
  projectDir: string,
  given: Record<string, unknown> | undefined,
  played: Record<string, unknown>,
  where: string,
  composition: string,
): string[] {
  const fromDefaults = Object.fromEntries(
    Object.entries(played).filter(([key]) => given === undefined || !(key in given)),
  );
  return [
    ...new Set([
      ...propsAssets(projectDir, given, where),
      ...propsAssets(projectDir, fromDefaults, `the default props of composition "${composition}"`),
    ]),
  ];
}

/**
 * The esbuild API, as far as the motion tools use it.
 */
export interface Esbuild {
  build: (options: Record<string, unknown>) => Promise<unknown>;
}

/**
 * The esbuild options that bundle the code of a motion project against the motion cache: bare
 * imports resolve in the cache, React and Remotion always to its one copy (a second React breaks
 * hooks), JSX with the automatic runtime, and fonts and images inline as data: URLs, since the
 * preview frame loads nothing else.
 */
export function bundleOptions(cacheDir: string, codeDir: string): Record<string, unknown> {
  const inline = ['.ttf', '.otf', '.woff', '.woff2', '.png', '.jpg', '.jpeg', '.gif', '.webp'];
  return {
    bundle: true,
    absWorkingDir: codeDir,
    nodePaths: [join(cacheDir, 'node_modules')],
    alias: Object.fromEntries(
      ['react', 'react-dom', 'remotion', '@remotion/player'].map((name) => [
        name,
        motionPackageDir(cacheDir, name),
      ]),
    ),
    jsx: 'automatic',
    loader: { ...Object.fromEntries(inline.map((ext) => [ext, 'dataurl'])), '.svg': 'dataurl' },
    logLevel: 'silent',
    legalComments: 'none',
  };
}

/**
 * Turns an esbuild failure into a ToolFailure that names the first error and where it is, so
 * the agent can fix its code.
 */
export function buildFailure(error: unknown, codePath: string): ToolFailure {
  const first = (
    error as {
      errors?: { text: string; location?: { file: string; line: number; column: number } }[];
    }
  ).errors?.[0];
  const where =
    first?.location === undefined
      ? ''
      : ` at ${first.location.file}:${first.location.line}:${first.location.column}`;
  return new ToolFailure(
    `the motion code in ${codePath} does not build: ${first?.text ?? (error as Error).message}${where}`,
    'fix the code, then run the command again',
  );
}

/**
 * Reads what composition `id` declares in `compositions.tsx`: the file is bundled for Node and
 * loaded, without drawing a frame. Throws a ToolFailure that lists the ids when there is no such
 * composition, or when an entry lacks a size, a frame rate or a length.
 */
export async function readComposition(
  cacheDir: string,
  code: { dir: string; path: string },
  id: string,
  outDir: string,
): Promise<CompositionMeta> {
  const esbuild = await loadMotionPackage<Esbuild>(cacheDir, 'esbuild');
  const outfile = join(outDir, 'compositions.mjs');
  try {
    await esbuild.build({
      ...bundleOptions(cacheDir, code.dir),
      entryPoints: [join(code.dir, COMPOSITIONS_FILE)],
      outfile,
      platform: 'node',
      format: 'esm',
    });
  } catch (error) {
    throw buildFailure(error, code.path);
  }
  const loaded = (await import(pathToFileURL(outfile).href)) as { compositions?: unknown };
  const list = Array.isArray(loaded.compositions)
    ? (loaded.compositions as Record<string, unknown>[])
    : [];
  const ids = list.map((entry) => String(entry['id']));
  const entry = list.find((candidate) => candidate['id'] === id);
  if (entry === undefined) {
    throw new ToolFailure(
      `no composition "${id}" in ${code.path}/${COMPOSITIONS_FILE}`,
      ids.length === 0
        ? `export const compositions = [{ id, component, width, height, fps, durationInFrames, defaultProps }] from ${COMPOSITIONS_FILE}`
        : `pass --composition with one of: ${ids.join(', ')}`,
    );
  }
  const whole = (name: string) => {
    const value = entry[name];
    // A frame rate may be a fraction (29.97); sizes and the length are whole numbers.
    const ok = name === 'fps' ? Number.isFinite(value) : Number.isInteger(value);
    if (typeof value !== 'number' || !ok || value <= 0) {
      throw new ToolFailure(
        `composition "${id}" has no ${name === 'fps' ? '' : 'whole '}number ${name} above 0`,
        `set ${name} in its entry of ${COMPOSITIONS_FILE}`,
      );
    }
    return value;
  };
  return {
    id,
    width: whole('width'),
    height: whole('height'),
    fps: whole('fps'),
    duration_in_frames: whole('durationInFrames'),
    defaultProps: (entry['defaultProps'] ?? {}) as Record<string, unknown>,
  };
}
