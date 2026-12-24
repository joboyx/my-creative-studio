import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readSync,
  statSync,
} from 'node:fs';
import { extname, join } from 'node:path';
import { z } from 'zod';
import { RunFormatError, appendAsset, readAssets } from '../log.js';
import { playablePath, previewPath } from '../playable.js';
import { shippingHash } from '../rules/delivery.js';
import type { RunState } from '../run-state.js';
import { type AssetRecord, type AssetType, assetRecord } from '../schema/asset.js';
import { type EventOf, FORMAT_VERSION, type StudioEvent, eventData } from '../schema/event.js';
import { newAssetId } from '../schema/ids.js';
import { ToolFailure } from './contract.js';
import { type WriteResult, type WriterContext, checkWrite, writeEvent } from '../writer.js';

/**
 * A new asset to take into a project: a file and what its record says.
 */
export interface NewAsset {
  /**
   * The asset id; a new one when not given (a tool run makes it first, for its checks).
   */
  id?: string;
  /**
   * The run the asset is added to.
   */
  run: string;
  /**
   * The absolute path of the file. It is copied; the file itself is not changed.
   */
  file: string;
  /**
   * The absolute path of the file's preview for the page, copied to
   * `assets/<capability>/<asset_id>.preview.mp4` (see `ToolRunOutput.preview`).
   */
  preview?: string;
  /**
   * The capability that made the file; the copy goes to `assets/<capability>/`.
   */
  capability: string;
  /**
   * The media type.
   */
  type: AssetType;
  /**
   * The ids of the assets the file was made from.
   */
  parents: string[];
  /**
   * How the file was made.
   */
  made: AssetRecord['made'];
  /**
   * What making the file cost in US dollars.
   */
  cost_usd: number;
  /**
   * Where the file comes from and who may use it.
   */
  rights: AssetRecord['rights'];
  /**
   * The shot or output the asset is a take for.
   */
  slot?: string;
  /**
   * The platform and deliverable the asset is the final file of (`deliver.platform`), and the
   * presets it serves when it serves more than one.
   */
  deliver?: { platform: string; deliverable: string; platforms?: string[] };
  /**
   * The earlier deliveries this delivered file replaced, and where each file was moved.
   */
  supersedes?: { asset: string; path: string }[];
}

/**
 * The SHA-256 of a file as `sha256:<hex>`. It reads the file in parts, so a long source film
 * does not have to fit in memory.
 */
export function hashFile(path: string): string {
  const fd = openSync(path, 'r');
  try {
    return hashFd(fd);
  } finally {
    closeSync(fd);
  }
}

/**
 * The SHA-256 of an open file as `sha256:<hex>`, read from its start without moving its
 * position, so the same handle can then serve the bytes that were hashed.
 */
export function hashFd(fd: number): string {
  const hash = createHash('sha256');
  const buffer = Buffer.alloc(1 << 20);
  let at = 0;
  let read: number;
  while ((read = readSync(fd, buffer, 0, buffer.length, at)) > 0) {
    hash.update(buffer.subarray(0, read));
    at += read;
  }
  return `sha256:${hash.digest('hex')}`;
}

/**
 * Decides whether every file of a run is still the file the run recorded, before the user is
 * asked at the final gate and when the user answers it: what the page shows the user must be
 * what may ship. For each asset of the run with a record, the file (and the preview the page
 * plays in its place, when the run recorded one) must have the hash from the event log
 * (`expected`, see `shippingHash`; `previews` holds the logged preview hashes). A file changed on
 * disk, or gone, is refused with `asset_changed`. Only a ProRes intermediate that `mycs end`
 * removed (`ended`, see `RunState.endedIntermediates`) may be gone: its preview, which the user
 * sees, then stands for it.
 */
export function checkRunFiles(
  projectDir: string,
  assets: readonly string[],
  expected: (record: AssetRecord) => string,
  previews: Readonly<Record<string, string>>,
  ended: readonly string[],
): Extract<AssetFileDecision, { ok: false }> | null {
  const records = new Map(readAssets(projectDir).map((record) => [record.id, record]));
  for (const id of assets) {
    const record = records.get(id);
    if (record === undefined) continue;
    const want = expected(record);
    const now = hashOrGone(join(projectDir, record.path));
    const preview = previews[id];
    const playable = playablePath(record);
    const removed = now === GONE && playable !== record.path && ended.includes(id);
    if ((now !== want && !removed) || record.hash !== want) return assetChanged(record, now, want);
    if (preview !== undefined && playable !== record.path) {
      const shown = hashOrGone(join(projectDir, playable));
      if (shown !== preview) return assetChanged({ ...record, path: playable }, shown, preview);
    }
  }
  return null;
}

/**
 * `checkRunFiles` for every asset of a run state, against the hashes of its event log: the
 * check of `gate open final` and of a passing final answer.
 */
export function checkFinalFiles(
  projectDir: string,
  state: RunState,
): Extract<AssetFileDecision, { ok: false }> | null {
  return checkRunFiles(
    projectDir,
    Object.keys(state.assets),
    (record) => shippingHash(state, record.id, record.hash),
    state.previewHashes,
    state.endedIntermediates,
  );
}

const GONE = 'none (the file is gone)';

// A recorded file that is gone does not match its hash: the step asks for it back.
function hashOrGone(path: string): string {
  try {
    return hashFile(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return GONE;
    throw error;
  }
}

/*
 * What to say to a step that reads the own file of a ProRes intermediate that is gone, or null
 * when the file is there. `mycs end` removes such a file and keeps its preview, which is too light
 * to work from or to ship.
 */
function removedIntermediate(
  projectDir: string,
  record: AssetRecord,
): { problem: string; fix: string } | null {
  if (playablePath(record) === record.path || existsSync(join(projectDir, record.path))) {
    return null;
  }
  return {
    problem: `The ProRes file of ${record.id} (${record.path}) is gone: mycs end removes these files and keeps only their light previews`,
    fix: `render it again (mycs run ${record.made.tool}, with the settings in its asset record) and use the new asset`,
  };
}

/**
 * The `asset_changed` refusal of a step that reads the file of `record`, a ProRes intermediate that
 * is gone: it says to render the file again. Null when the file is there.
 */
export function checkIntermediate(
  projectDir: string,
  record: AssetRecord,
): Extract<AssetFileDecision, { ok: false }> | null {
  const removed = removedIntermediate(projectDir, record);
  if (removed === null) return null;
  const message = `${removed.problem}. To unblock: ${removed.fix}.`;
  return { ok: false, code: 'asset_changed', message };
}

/**
 * The absolute path of the file of an asset that a step reads. Throws a ToolFailure that says to
 * render the file again when it is a ProRes intermediate that is gone.
 */
export function assetFile(projectDir: string, record: AssetRecord): string {
  const removed = removedIntermediate(projectDir, record);
  if (removed !== null) throw new ToolFailure(removed.problem, removed.fix);
  return join(projectDir, record.path);
}

/**
 * The answer to a step that ships a recorded file: the private copy to read, or an
 * `asset_changed` refusal.
 */
export type AssetFileDecision =
  { ok: true; file: string } | { ok: false; code: 'asset_changed'; message: string };

/**
 * Copies the file of an asset once into `dir`, a temp folder outside the project, and decides
 * whether the copy is the file the run recorded: its SHA-256 and the record's own hash both equal
 * `expected`, the hash from the event log (see `shippingHash`). A delivery and an upload then
 * read only the copy, so a file swapped or edited in the project after this check never ships; a
 * file changed before it, or a record rewritten to match one, is refused with `asset_changed`. A
 * symlink is followed and its bytes are copied, so the hash covers what is read. A ProRes
 * intermediate that is gone is refused with the step that brings it back (`checkIntermediate`).
 * A disk too full for the copy throws a ToolFailure that names the space it needs and how to move
 * the temp folder.
 *
 * What this protects against: an agent that acts through the CLI and the project folder. It does
 * not protect against an agent that edits the tool's own files, its temp folders (this copy among
 * them) or the CLI itself: a process of the same OS user that writes there can change the tool,
 * as it can rewrite `dist/` or the event log by hand. The copy stays outside the project folder so
 * that a swap of it is in that second class, never something a step of a run does.
 */
export function copyAssetFile(
  projectDir: string,
  record: AssetRecord,
  expected: string,
  dir: string,
): AssetFileDecision {
  const removed = checkIntermediate(projectDir, record);
  if (removed !== null) return removed;
  const copy = privateCopy(join(projectDir, record.path), dir, record.id);
  if (copy.hash === expected && record.hash === expected) return { ok: true, file: copy.file };
  return assetChanged(record, copy.hash, expected);
}

/**
 * Copies a file once into `dir`, a temp folder outside the project, as `<what><ext>`, and hashes
 * the copy: the step then reads or sends only the copy, whose hash it has checked (see
 * `copyAssetFile`). A disk too full for the copy throws a ToolFailure that names the space it
 * needs and how to move the temp folder.
 */
export function privateCopy(
  from: string,
  dir: string,
  what: string,
): { file: string; hash: string } {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${what}${extname(from).toLowerCase()}`);
  try {
    // EXCL: the copy is new. FICLONE: a copy-on-write clone where the file system has one (APFS,
    // btrfs), which costs no space or time; else a full copy.
    copyFileSync(from, file, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOSPC') throw error;
    throw new ToolFailure(
      `No space left to copy ${what} (${statSync(from).size} bytes) to ${dir}, the temp folder where the studio checks a file before it ships or is shared`,
      `free at least ${statSync(from).size} bytes there, or point TMPDIR (TEMP on Windows) at a disk with room, then run the step again`,
    );
  }
  return { file, hash: hashFile(file) };
}

/**
 * The hash the run recorded for the file the page plays of an asset (`playablePath`): the hash of
 * its first `asset.add` (the record's, for a log from before the event held one), or of its
 * preview (`preview_hash`). Undefined for a preview logged before `asset.add` held its hash: that
 * legacy file is shown and shared unchecked. The page server (`/media/`) and the snapshots check
 * a file against it.
 */
export function playedFileHash(
  events: readonly StudioEvent[],
  record: AssetRecord,
): string | undefined {
  let hash: string | undefined;
  let preview: string | undefined;
  for (const event of events) {
    if (event.type !== 'asset.add') continue;
    const { data } = event as EventOf<'asset.add'>;
    if (data.asset !== record.id) continue;
    hash ??= data.hash;
    preview ??= data.preview_hash;
  }
  return playablePath(record) === record.path ? (hash ?? record.hash) : preview;
}

/**
 * The `asset_changed` refusal of a file whose bytes are not the ones the run recorded: `now` is
 * their hash, `expected` the recorded one.
 */
export function assetChanged(
  record: Pick<AssetRecord, 'id' | 'path'>,
  now: string,
  expected: string,
): Extract<AssetFileDecision, { ok: false }> {
  return {
    ok: false,
    code: 'asset_changed',
    message: `The file of ${record.id} (${record.path}) changed after it was recorded: its hash is now ${now}, and the run recorded ${expected}. Only the file the run recorded, which the user saw, may ship. To unblock: put the recorded file back; or add the new file as a new asset (mycs asset add <file>), take it through review, and let the user pass the final gate again.`,
  };
}

/**
 * Takes a file into the project as a new asset: copies it to
 * `assets/<capability>/<asset_id>.<ext>` (never over an existing file), appends its immutable
 * record to `assets.jsonl`, then writes `asset.add` through the one writer. The record and the
 * event data are checked against their schemas before anything is written, so a bad value
 * (an empty slot) leaves no file, record or event. The record comes before its `asset.add`, so a
 * reader that sees the event finds the record. An event the writer refuses (`checkWrite`) is
 * returned as `added` before any file or record is written. Throws a RunFormatError for a bad
 * value.
 */
export function addAsset(
  context: WriterContext,
  asset: NewAsset,
): { record: AssetRecord; added: WriteResult<'asset.add'> } {
  const id = asset.id ?? newAssetId();
  // The record path uses `/` on every platform, so a log made on one machine reads on another.
  const path = `assets/${asset.capability}/${id}${extname(asset.file).toLowerCase()}`;
  const record = valid(assetRecord, 'asset record', {
    v: FORMAT_VERSION,
    id,
    path,
    type: asset.type,
    hash: hashFile(asset.file),
    parents: asset.parents,
    made: asset.made,
    cost_usd: asset.cost_usd,
    rights: asset.rights,
  });
  const data = valid(eventData['asset.add'], 'asset.add data', {
    asset: id,
    ...(asset.slot === undefined ? {} : { slot: asset.slot }),
    ...(asset.deliver === undefined ? {} : { deliver: asset.deliver }),
    ...(asset.supersedes === undefined ? {} : { supersedes: asset.supersedes }),
    hash: record.hash,
    // The page plays the preview in place of the file, so what it shows is recorded too.
    ...(asset.preview === undefined ? {} : { preview_hash: hashFile(asset.preview) }),
  });
  const event = { run: asset.run, by: 'studio', type: 'asset.add', data } as const;
  // A refused take (a gate waits for the user) must leave no file or record behind.
  const refusal = checkWrite(context, event);
  if (refusal !== null) return { record, added: refusal };
  mkdirSync(join(context.projectDir, 'assets', asset.capability), { recursive: true });
  // EXCL: never overwrite. FICLONE: a copy-on-write clone where the file system has it.
  copyFileSync(
    asset.file,
    join(context.projectDir, path),
    constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE,
  );
  if (asset.preview !== undefined) {
    copyFileSync(
      asset.preview,
      join(context.projectDir, previewPath(asset.capability, id)),
      constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE,
    );
  }
  appendAsset(context.projectDir, record);
  const added = writeEvent(context, event);
  return { record, added };
}

/**
 * Parses a value with a schema, or throws a RunFormatError that names what was checked.
 */
export function valid<T>(schema: z.ZodType<T>, what: string, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new RunFormatError(
      `invalid ${what}: ${z.prettifyError(parsed.error).replaceAll('\n', ' ')}`,
    );
  }
  return parsed.data;
}

/**
 * Returns the record of an asset id from the project's `assets.jsonl`, or undefined.
 */
export function findAsset(projectDir: string, id: string): AssetRecord | undefined {
  return readAssets(projectDir).find((record) => record.id === id);
}

/**
 * The rights of a file that a local tool drew from the run's own code or spec alone (a Blender
 * scene script, a design spec of text and shapes, a motion project with no media): the run's own
 * work, licence `own`, with the script or spec it was made from as its source. No model made it
 * and it shows no person. A tool records these only when the output holds nothing it did not draw
 * itself; media it read from an asset make that asset a parent, whose rights apply instead.
 */
export function ownWorkRights(source: string): AssetRecord['rights'] {
  return { source, licence: 'own', ai_made: false, people: [] };
}

/**
 * The rights of a file made from other assets: the licences of all parents (joined with `AND`
 * when they differ), their shared source, every person in them, and AI-made when a generative
 * model made it (`generated`) or any parent is AI-made. A file made from no asset has the licence
 * `unknown`: the studio does not guess rights (a tool that drew the file from its own code says
 * so with `ownWorkRights`).
 */
export function derivedRights(
  parents: readonly AssetRecord[],
  generated = false,
): AssetRecord['rights'] {
  const licences = [...new Set(parents.map((parent) => parent.rights.licence))];
  const sources = [...new Set(parents.map((parent) => parent.rights.source))];
  return {
    source: sources.length === 1 ? (sources[0] ?? null) : null,
    licence: licences.length === 0 ? 'unknown' : licences.join(' AND '),
    ai_made: generated || parents.some((parent) => parent.rights.ai_made),
    people: [...new Set(parents.flatMap((parent) => parent.rights.people))],
  };
}
