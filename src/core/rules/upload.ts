import type { RunState } from '../run-state.js';
import { checkDelivery, checkFinalGate, checkSourceDelivery } from './delivery.js';

/**
 * The upload add-on: posting a delivered file to a platform in the user's name.
 *
 * It is off until the user lists a platform in the `upload` key of the home settings (a project
 * can never turn it on). Each upload needs the user's go (`--by user`, the authority rule on
 * `upload.start`), and only a file that was delivered, after the final gate, with no check that
 * blocks it, can go. The studio records the platform's id and address as `upload.done`.
 *
 * @module
 */

/**
 * The platforms the add-on has an adapter for.
 */
export const UPLOAD_PLATFORMS = ['youtube'] as const;

/**
 * A platform the add-on can post to.
 */
export type UploadPlatform = (typeof UPLOAD_PLATFORMS)[number];

/**
 * The answer to an upload request: go on, or a refusal whose message names the step that
 * unblocks it.
 */
export type UploadDecision = { ok: true } | { ok: false; code: string; message: string };

/**
 * Decides whether the add-on is on for a platform: the home settings list it in
 * `upload.platforms`. `settingsFile` is the home settings file, named in the message.
 */
export function checkUploadEnabled(
  enabled: readonly string[] | undefined,
  platform: string,
  settingsFile: string,
): UploadDecision {
  if (enabled?.includes(platform) === true) return { ok: true };
  return {
    ok: false,
    code: 'upload_disabled',
    message: `Uploading to ${platform} is an add-on that posts in the user's name, and it is off. Only the user turns it on, in their home settings (${settingsFile}): "upload": {"platforms": ["${platform}"]}. Never write that setting yourself; give the user the delivered file in deliver/ instead.`,
  };
}

/**
 * Decides whether a file may be uploaded, in this order: it is a delivered file of the run
 * (`not_delivered`); the final gate passed when it asks (`final_missing`); no check of the run
 * and none of the file blocks delivery and the file is not rejected (`delivery_blocked`); it is
 * not on that platform already (`already_uploaded`).
 */
export function checkUploadable(state: RunState, asset: string, platform: string): UploadDecision {
  const delivered = state.deliveries.find((entry) => entry.asset === asset);
  if (delivered === undefined) {
    const files = state.deliveries.map(
      (entry) => `${entry.asset} (${entry.platform}/${entry.deliverable})`,
    );
    return {
      ok: false,
      code: 'not_delivered',
      message: `${asset} is not a delivered file of this run; only a delivered file can be uploaded. ${files.length === 0 ? 'Deliver it first (mycs run deliver.platform or mycs run deliver.file), then upload the asset_id it prints.' : `Delivered files: ${files.join(', ')}.`}`,
    };
  }
  const final = checkFinalGate(state, 'upload');
  if (!final.ok) return final;
  const run = checkDelivery(state, 'upload');
  if (!run.ok) return run;
  const own = checkSourceDelivery(state, asset);
  if (!own.ok) return own;
  const done = state.uploads.find((entry) => entry.asset === asset && entry.platform === platform);
  if (done !== undefined) {
    return {
      ok: false,
      code: 'already_uploaded',
      message: `${asset} is on ${platform} already: ${done.url} (id ${done.id}). A second upload would post it twice; to replace it, the user deletes it on ${platform} first, then asks for a new upload of a new delivered file.`,
    };
  }
  return { ok: true };
}
