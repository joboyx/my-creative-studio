import { createHash } from 'node:crypto';
import { closeSync, constants, copyFileSync, mkdirSync, openSync, readSync } from 'node:fs';
import { extname, join } from 'node:path';
import { z } from 'zod';
import { RunFormatError, appendAsset, readAssets } from '../log.js';
import { previewPath } from '../playable.js';
import { type AssetRecord, type AssetType, assetRecord } from '../schema/asset.js';
import { FORMAT_VERSION, eventData } from '../schema/event.js';
import { newAssetId } from '../schema/ids.js';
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
   * The platform and deliverable the asset is the final file of (`deliver.platform`).
   */
  deliver?: { platform: string; deliverable: string };
}

/**
 * The SHA-256 of a file as `sha256:<hex>`. It reads the file in parts, so a long source film
 * does not have to fit in memory.
 */
export function hashFile(path: string): string {
  const hash = createHash('sha256');
  const buffer = Buffer.alloc(1 << 20);
  const fd = openSync(path, 'r');
  try {
    let read: number;
    while ((read = readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      hash.update(buffer.subarray(0, read));
    }
  } finally {
    closeSync(fd);
  }
  return `sha256:${hash.digest('hex')}`;
}

/**
 * The answer to a step that ships a recorded file: the private copy to read, or an
 * `asset_changed` refusal.
 */
export type AssetFileDecision =
  { ok: true; file: string } | { ok: false; code: 'asset_changed'; message: string };

/**
 * Copies the file of an asset once into `dir`, a folder only this step writes, and decides
 * whether the copy is the file the run recorded: its SHA-256 and the record's own hash both equal
 * `expected`, the hash from the event log (see `shippingHash`). A delivery and an upload then
 * read only the copy, so a file swapped or edited on disk after this check never ships; a file
 * changed before it, or a record rewritten to match one, is refused with `asset_changed`. A
 * symlink is followed and its bytes are copied, so the hash covers what is read.
 */
export function copyAssetFile(
  projectDir: string,
  record: AssetRecord,
  expected: string,
  dir: string,
): AssetFileDecision {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${record.id}${extname(record.path).toLowerCase()}`);
  // EXCL: the copy is new, never a file someone else put there first.
  copyFileSync(join(projectDir, record.path), file, constants.COPYFILE_EXCL);
  const now = hashFile(file);
  if (now === expected && record.hash === expected) return { ok: true, file };
  return assetChanged(record, now, expected);
}

function assetChanged(record: AssetRecord, now: string, expected: string): AssetFileDecision {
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
    hash: record.hash,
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
 * The rights of a file made from other assets: the licences of all parents (joined with `AND`
 * when they differ), their shared source, every person in them, and AI-made when a generative
 * model made it (`generated`) or any parent is AI-made. A file made from no asset has the licence
 * `unknown`: the studio does not guess rights.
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
