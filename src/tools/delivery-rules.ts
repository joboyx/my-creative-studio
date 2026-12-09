import { existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { readAssets, readEvents } from '../core/log.js';
import { fold } from '../core/projection.js';
import {
  checkDelivery,
  checkFinalGate,
  checkRedelivery,
  checkSourceDelivery,
  shippingHash,
} from '../core/rules/delivery.js';
import {
  type RunState,
  currentDeliveries,
  deliveredPath,
  servedPlatforms,
} from '../core/run-state.js';
import { copyAssetFile } from '../core/tools/assets.js';
import { ToolFailure, type ToolRunInput } from '../core/tools/contract.js';
import { DELIVERABLE_NAME } from '../core/versions.js';
import { type Refused, refused } from '../core/writer.js';

/**
 * The delivery rules every delivering tool runs before any work, in the order of `mycs end`: no
 * check of the run blocks delivery (`delivery_blocked`), the source is not rejected and has no
 * blocking check of its own (`delivery_blocked`), and the final gate passed when it asks the user
 * (`final_missing`), on the run as it is now, with `source` (the asset that ships) a version, take
 * or pick at the pass and every input asset in the run then (`final_stale`). Then the file of
 * every input asset is copied once into the tool's own `outDir`, and each copy must have the hash
 * the run recorded (`asset_changed`). Returns the run state and `input` with every asset's `file`
 * set to its checked copy, or the refusal. The tool reads only that `input`, so a file swapped
 * or edited in the project while the tool runs never ships.
 */
export function deliveryPreflight<
  T extends Pick<ToolRunInput, 'projectDir' | 'run' | 'assets' | 'outDir'>,
>(input: T, source: string | undefined): { state: RunState; input: T } | Refused {
  const state = fold(readEvents(input.projectDir), input.run);
  const decision = checkDelivery(state, 'deliver');
  if (!decision.ok) return refused(decision.code, decision.message);
  if (source !== undefined) {
    const own = checkSourceDelivery(state, source);
    if (!own.ok) return refused(own.code, own.message);
  }
  // Every input is bound to the pass, not only the file that ships.
  const inputs = Object.values(input.assets).map(({ record }) => record.id);
  const final = checkFinalGate(
    state,
    'deliver',
    source === undefined ? { inputs } : { ships: source, inputs },
  );
  if (!final.ok) return refused(final.code, final.message);
  const assets: ToolRunInput['assets'] = {};
  for (const [name, { record }] of Object.entries(input.assets)) {
    const copy = copyAssetFile(
      input.projectDir,
      record,
      shippingHash(state, record.id, record.hash),
      join(input.outDir, 'inputs'),
    );
    if (!copy.ok) return refused(copy.code, copy.message);
    assets[name] = { record, file: copy.file };
  }
  return { state, input: { ...input, assets } };
}

/**
 * Checks the deliverable name. Throws a ToolFailure that says what to do.
 */
export function checkDeliverableName(deliverable: string): void {
  if (!DELIVERABLE_NAME.test(deliverable)) {
    throw new ToolFailure(
      `"${deliverable}" is not a deliverable name`,
      'use lowercase letters, digits and -, such as clip-1',
    );
  }
}

/**
 * Decides where a delivery goes: `deliver/<folder>/<deliverable><ext>`, or a refusal. The new
 * file serves `platforms` (one file for several presets), else `folder` alone. Its name is taken
 * when a file is at the target, and also when a current delivery of the same deliverable in
 * another folder serves one of those platforms: one platform never gets two current files. A
 * taken name is freed only when each such earlier delivery may be replaced: by a later version
 * of the same deliverable that the user passed at the final gate, or by a rights log of a
 * changed delivered set (`checkRedelivery`); then `supersedes` lists them, and the runtime moves
 * each file to `deliver/superseded/` before it writes the new one. Any other taken name is
 * refused with `already_delivered`. `source` is the asset that ships, undefined for the rights
 * log.
 */
export function deliveryTarget(
  projectDir: string,
  state: RunState,
  where: { folder: string; deliverable: string; ext: string; platforms?: readonly string[] },
  source: string | undefined,
): { target: string; supersedes?: { asset: string; delivered: string }[] } | Refused {
  const { folder, deliverable, ext } = where;
  checkDeliverableName(deliverable);
  const target = deliveredPath({ platform: folder, deliverable }, ext);
  const records = new Map(readAssets(projectDir).map((record) => [record.id, record]));
  const parentsOf = (asset: string) => records.get(asset)?.parents ?? [];
  const served = new Set(where.platforms ?? [folder]);
  /*
   * A file in the same folder under another extension (an SRT next to a VTT) is a file of its
   * own; a file in another folder that serves one of these platforms is not.
   */
  const earlier = currentDeliveries(state)
    .map((entry) => ({
      entry,
      delivered: deliveredPath(entry, extname(records.get(entry.asset)?.path ?? '')),
    }))
    .filter(
      ({ entry, delivered }) =>
        delivered === target ||
        (entry.deliverable === deliverable &&
          entry.platform !== folder &&
          servedPlatforms(entry).some((platform) => served.has(platform))),
    );
  const taken = existsSync(join(projectDir, target));
  if (taken && !earlier.some(({ delivered }) => delivered === target)) {
    const decision = checkRedelivery(state, { target, earlier: undefined, source, parentsOf });
    if (!decision.ok) return refused(decision.code, decision.message);
  }
  for (const { entry, delivered } of earlier) {
    const decision = checkRedelivery(state, {
      target: delivered,
      earlier: entry,
      source,
      parentsOf,
    });
    if (decision.ok) continue;
    const elsewhere = earlier.filter((other) => other.delivered !== target);
    if (elsewhere.length === 0) return refused(decision.code, decision.message);
    const folders = elsewhere.map((other) => `deliver/${other.entry.platform}/`).join(' and ');
    const sets = elsewhere
      .map((other) => `--platform ${servedPlatforms(other.entry).join(',')}`)
      .join(' or ');
    return refused(
      decision.code,
      `${decision.message} The new file for ${[...served].join(', ')} would serve a platform that the current ${deliverable} file in ${folders} serves already, so it counts as a delivery over that file. To deliver this file: deliver with the same platform set as that file (${sets}), or with a --platform set that does not overlap it.`,
    );
  }
  if (earlier.length === 0) return { target };
  return {
    target,
    supersedes: earlier.map(({ entry, delivered }) => ({ asset: entry.asset, delivered })),
  };
}
