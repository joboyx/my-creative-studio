import { constants, copyFileSync, mkdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import { withLogLock } from './log-lock.js';
import { readEvents } from './log.js';
import type { AssetRecord } from './schema/asset.js';
import { type Author, isKnownEvent } from './schema/event.js';
import { checkIntermediate } from './tools/assets.js';
import { type WriteResult, type WriterContext, checkWrite, refused, writeEvent } from './writer.js';

/**
 * A deliverable name: lowercase letters, digits and `-`. It is also a folder name under
 * `renders/` and `deliver/`, so it can hold no slash and no `..`.
 */
export const DELIVERABLE_NAME = /^[a-z0-9][a-z0-9-]*$/;

/**
 * One new version of a deliverable.
 */
export interface NewVersion {
  /**
   * The run the version is added to.
   */
  run: string;
  /**
   * The deliverable name (see `DELIVERABLE_NAME`).
   */
  deliverable: string;
  /**
   * The asset of this version.
   */
  asset: AssetRecord;
  /**
   * Who adds the version: the agent (`mycs version add`) or the studio (a tool run).
   */
  by: Author;
}

/**
 * Records an asset as the next version of a deliverable: copies its file to
 * `renders/<deliverable>/v<N>.<ext>` (never over an existing file) and writes `version.add`. The
 * number is one more than the highest version of the deliverable in the whole project, since
 * `renders/<deliverable>/` is shared by every run; the log lock keeps two parallel adds from
 * taking the same number. An asset whose ProRes file `mycs end` removed is refused with
 * `asset_changed` (`checkIntermediate`). Returns the write result, the number and the path relative
 * to the project folder.
 */
export function addVersion(
  context: WriterContext,
  input: NewVersion,
): { written: WriteResult<'version.add'>; version: number; path: string } {
  const { run, deliverable, asset, by } = input;
  return withLogLock(context.projectDir, () => {
    const taken = readEvents(context.projectDir).flatMap((e) =>
      isKnownEvent(e) && e.type === 'version.add' && e.data.deliverable === deliverable
        ? [e.data.version]
        : [],
    );
    const version = Math.max(0, ...taken) + 1;
    const path = `renders/${deliverable}/v${version}${extname(asset.path)}`;
    const event = {
      run,
      by,
      type: 'version.add',
      data: { deliverable, version, asset: asset.id },
    } as const;
    // A refused version (a gate waits for the user) must leave no file in renders/.
    const refusal = checkWrite(context, event);
    if (refusal !== null) return { written: refusal, version, path };
    const removed = checkIntermediate(context.projectDir, asset);
    if (removed !== null) {
      return { written: refused(removed.code, removed.message), version, path };
    }
    mkdirSync(join(context.projectDir, 'renders', deliverable), { recursive: true });
    copyFileSync(
      join(context.projectDir, asset.path),
      join(context.projectDir, path),
      constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE,
    );
    const written = writeEvent(context, event);
    return { written, version, path };
  });
}
