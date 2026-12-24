import type { AssetRecord, CheckResult, StudioEvent } from '../../../src/core/pure.js';
import { type RunState, isKnownEvent } from '../../../src/core/pure.js';

/**
 * What the Now view looks up by asset, read once per model: a run can hold thousands of checks
 * and files, so no part searches them on its own.
 *
 * @module
 */

/**
 * A word on a file by someone who looked at it: a review, or a note of the user.
 */
export interface Verdict {
  /**
   * The asset id.
   */
  asset: string;
  /**
   * The 0-based index of its event in the run.
   */
  index: number;
  /**
   * True when it asks for a change.
   */
  fail: boolean;
  /**
   * What it asks for, in the words of the reviewer or the user, or null for a pass.
   */
  reason: string | null;
  /**
   * The score of a review, if it has one.
   */
  value: CheckResult['value'];
  /**
   * True for a note of the user, false for a review.
   */
  note: boolean;
  /**
   * True for a note that nobody has answered.
   */
  open: boolean;
}

/**
 * The records, checks and verdicts of a run by asset id.
 */
export interface RunFacts {
  /**
   * The asset records.
   */
  byId: ReadonlyMap<string, AssetRecord>;
  /**
   * The latest result of each check, oldest first.
   */
  checksOf: ReadonlyMap<string, readonly CheckResult[]>;
  /**
   * The reviews and the notes of the user.
   */
  verdictsOf: ReadonlyMap<string, readonly Verdict[]>;
  /**
   * The first picture that was made from an asset, such as its contact sheet.
   */
  pictureOf: ReadonlyMap<string, AssetRecord>;
}

const REVIEW_KINDS = new Set<CheckResult['kind']>(['reviewed', 'human']);

/**
 * True when a check is the verdict of a review, by a reviewer or a person; a review that did not
 * run is no verdict.
 */
export function isReview(check: Pick<CheckResult, 'kind' | 'verdict'>): boolean {
  return REVIEW_KINDS.has(check.kind) && check.verdict !== 'not_run';
}

/**
 * A failed check in words: what the reviewer or the tool wrote, else its name and value.
 */
export function reasonOf(check: CheckResult): string {
  if (check.evidence !== undefined && check.evidence.trim() !== '') return check.evidence;
  const value = check.value === undefined ? '' : ` (${check.value})`;
  return `The check “${check.name}” failed${value}.`;
}

/**
 * Reads the facts of a run.
 */
export function factsOf(
  state: RunState,
  events: readonly StudioEvent[],
  assets: readonly AssetRecord[],
): RunFacts {
  const push = <T>(map: Map<string, T[]>, key: string, value: T) => {
    const list = map.get(key);
    if (list === undefined) map.set(key, [value]);
    else list.push(value);
  };
  const checksOf = new Map<string, CheckResult[]>();
  const verdictsOf = new Map<string, Verdict[]>();
  for (const check of Object.values(state.checks)) {
    const { asset, index, value } = check;
    if (asset === undefined) continue;
    push(checksOf, asset, check);
    if (!isReview(check)) continue;
    const fail = check.verdict === 'fail';
    const reason = fail ? reasonOf(check) : null;
    push(verdictsOf, asset, { asset, index, fail, reason, value, note: false, open: false });
  }
  events.forEach((event, index) => {
    if (!isKnownEvent(event) || event.type !== 'note.add' || event.by !== 'user') return;
    const { note, asset, text } = event.data;
    if (asset === undefined) return;
    const open = state.notes[note]?.answers.length === 0;
    push(verdictsOf, asset, {
      asset,
      index,
      fail: true,
      reason: text,
      value: undefined,
      note: true,
      open,
    });
  });
  const pictureOf = new Map<string, AssetRecord>();
  for (const asset of assets) {
    if (asset.type !== 'image') continue;
    for (const parent of asset.parents) if (!pictureOf.has(parent)) pictureOf.set(parent, asset);
  }
  return {
    byId: new Map(assets.map((asset) => [asset.id, asset])),
    checksOf,
    verdictsOf,
    pictureOf,
  };
}
