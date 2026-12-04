import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readEvents } from '../core/log.js';
import { fold } from '../core/projection.js';
import {
  checkDelivery,
  checkFinalGate,
  checkSourceDelivery,
  shippingHash,
} from '../core/rules/delivery.js';
import { type RunState, deliveredPath } from '../core/run-state.js';
import { checkAssetFile } from '../core/tools/assets.js';
import { ToolFailure, type ToolRunInput } from '../core/tools/contract.js';
import { DELIVERABLE_NAME } from '../core/versions.js';
import { type Refused, refused } from '../core/writer.js';

/**
 * The delivery rules every delivering tool runs before any work, in the order of `mycs end`: no
 * check of the run blocks delivery (`delivery_blocked`), the source is not rejected and has no
 * blocking check of its own (`delivery_blocked`), and the final gate passed when it asks the user
 * (`final_missing`), on the run as it is now, with `source` (the asset that ships) a version, take
 * or pick at the pass and every input asset in the run then (`final_stale`). Then the
 * file of every input asset is the file its record names (`asset_changed`): a file replaced on
 * disk after the pass never ships. Returns the run state, or the refusal.
 */
export function deliveryPreflight(
  input: Pick<ToolRunInput, 'projectDir' | 'run' | 'assets'>,
  source: string | undefined,
): { state: RunState } | Refused {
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
  for (const { record } of Object.values(input.assets)) {
    const file = checkAssetFile(
      input.projectDir,
      record,
      shippingHash(state, record.id, record.hash),
    );
    if (!file.ok) return refused(file.code, file.message);
  }
  return { state };
}

/**
 * Checks the deliverable name and that `deliver/<folder>/<deliverable><ext>` is free: a delivered
 * file is never replaced. Throws a ToolFailure that says what to do.
 */
export function freeTarget(
  projectDir: string,
  folder: string,
  deliverable: string,
  ext: string,
): string {
  if (!DELIVERABLE_NAME.test(deliverable)) {
    throw new ToolFailure(
      `"${deliverable}" is not a deliverable name`,
      'use lowercase letters, digits and -, such as clip-1',
    );
  }
  const target = deliveredPath({ platform: folder, deliverable }, ext);
  if (existsSync(join(projectDir, target))) {
    throw new ToolFailure(
      `${target} exists: a delivered file is never replaced`,
      `move or delete ${target} to deliver this version, or deliver it under another --deliverable name`,
    );
  }
  return target;
}
