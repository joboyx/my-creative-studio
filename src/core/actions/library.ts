import { existsSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { InputError } from '../input-error.js';
import { readAssets, readEvents } from '../log.js';
import { fold } from '../projection.js';
import type { AssetRecord } from '../schema/asset.js';
import type { Author } from '../schema/event.js';
import { addAsset, hashFile } from '../tools/assets.js';
import { type Refused, type WriteResult, type WriterContext, refused } from '../writer.js';

/**
 * The capability of a reused file: its copy goes to `assets/library/`.
 */
export const REUSE_CAPABILITY = 'library';

/**
 * The tool id of an asset record made by `reuseAsset`.
 */
export const REUSE_TOOL = 'library.reuse';

/**
 * A request to reuse a file of an earlier run in a run of this project.
 */
export interface ReuseRequest {
  /**
   * The run that gets the file.
   */
  run: string;
  /**
   * The project folder the file comes from; the same folder as the context for a file of an
   * earlier run of this project.
   */
  fromDir: string;
  /**
   * The asset id in that project.
   */
  asset: string;
  /**
   * Who asks: the agent, or the user on the library page.
   */
  by: Author;
}

/**
 * Brings a file of an earlier run (of this project or another known one) into a run: copies it
 * to `assets/library/` as a new asset whose record keeps the rights record of the original
 * (licence, source, AI-made, people, author, attribution) and names where it came from. It cost
 * nothing in this run; its cost stays with the run that made it. A file from this project lists
 * the original as its parent. Refused with `run_closed` when the run has ended or stopped.
 * Throws an InputError when the asset is not in the project, or its file is gone or changed since
 * its record was written.
 */
export function reuseAsset(
  context: WriterContext,
  request: ReuseRequest,
): { record: AssetRecord; added: WriteResult<'asset.add'> } | Refused {
  const state = fold(readEvents(context.projectDir), request.run);
  if (state.ended || state.stopped) {
    return refused(
      'run_closed',
      `run ${request.run} has ${state.ended ? 'ended' : 'stopped'}, so it takes no new files: start a new run first (mycs run start --title <title> --size <size>), then reuse the file in it.`,
    );
  }
  const fromDir = resolve(request.fromDir);
  const original = readAssets(fromDir).find((record) => record.id === request.asset);
  if (original === undefined) {
    throw new InputError(
      `no asset "${request.asset}" in ${fromDir}`,
      'use an asset id that mycs library list --json prints for that project',
    );
  }
  const file = join(fromDir, original.path);
  if (!existsSync(file)) {
    throw new InputError(
      `the file of ${original.id} is gone: ${original.path}`,
      'pick another file',
    );
  }
  if (hashFile(file) !== original.hash) {
    throw new InputError(
      `the file of ${original.id} changed after its record was written: ${original.path}`,
      'pick another file; a changed file has no trusted rights record',
    );
  }
  const same = fromDir === resolve(context.projectDir);
  const { record, added } = addAsset(context, {
    run: request.run,
    file,
    capability: REUSE_CAPABILITY,
    type: original.type,
    parents: same ? [original.id] : [],
    made: {
      tool: REUSE_TOOL,
      deterministic: true,
      settings: {
        from_project: basename(fromDir),
        from_asset: original.id,
        from_hash: original.hash,
        reused_by: request.by,
      },
    },
    cost_usd: 0,
    rights: { ...original.rights },
  });
  return { record, added };
}
