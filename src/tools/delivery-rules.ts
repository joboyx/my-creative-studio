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
import { type RunState, currentDeliveries, deliveredPath } from '../core/run-state.js';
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
 * Decides where a delivery goes: `deliver/<folder>/<deliverable><ext>`, or a refusal. A free
 * path is the target. A taken one is replaced only by a later version of the same deliverable
 * that the user passed at the final gate, or by a rights log of a changed delivered set
 * (`checkRedelivery`); then `supersedes` names the earlier delivery, whose file the runtime moves
 * to `deliver/superseded/` before it writes the new one. Any other taken path is refused with
 * `already_delivered`. `source` is the asset that ships, undefined for the rights log.
 */
export function deliveryTarget(
  projectDir: string,
  state: RunState,
  where: { folder: string; deliverable: string; ext: string },
  source: string | undefined,
): { target: string; supersedes?: string } | Refused {
  const { folder, deliverable, ext } = where;
  checkDeliverableName(deliverable);
  const target = deliveredPath({ platform: folder, deliverable }, ext);
  if (!existsSync(join(projectDir, target))) return { target };
  const records = new Map(readAssets(projectDir).map((record) => [record.id, record]));
  const earlier = currentDeliveries(state).find(
    (entry) => deliveredPath(entry, extname(records.get(entry.asset)?.path ?? '')) === target,
  );
  const decision = checkRedelivery(state, {
    target,
    earlier,
    source,
    parentsOf: (asset) => records.get(asset)?.parents ?? [],
  });
  if (!decision.ok) return refused(decision.code, decision.message);
  return earlier === undefined ? { target } : { target, supersedes: earlier.asset };
}
