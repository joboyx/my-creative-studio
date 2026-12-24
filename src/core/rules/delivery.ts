import { versionBehind } from '../review.js';
import {
  type CheckResult,
  type DeliveryEntry,
  type FinalBinding,
  type ResolvedGate,
  type RunState,
  currentDeliveries,
} from '../run-state.js';
import {
  APPROVE,
  type Gate,
  countsAsAnswer,
  effectiveGateMode,
  isFreeRun,
  isGatePassed,
} from './gates.js';

/**
 * The answer on the `final` gate by which the user accepts the checks that did not run.
 */
export const ACCEPT_NOT_RUN = 'accept-not-run';

/**
 * Returns the checks that block delivery, in the order they were first recorded:
 *
 * - every check whose latest verdict is `fail`;
 * - every check whose latest verdict is `not_run`, unless a `gate.resolve` on the `final` gate
 *   with the answer `accept-not-run` came after that result (an agent answer at an `ask` gate
 *   does not count, see `countsAsAnswer`). A check recorded again after the acceptance needs a
 *   new acceptance.
 *
 * A check that did not run never counts as a pass. Only the checks of `liveChecks` block: a
 * check on a rejected asset does not, because the asset is not delivered (a re-cut clip is a new
 * asset with its own checks), and a check on an asset that is no take and no version (a source,
 * a probe report) is information only.
 */
export function deliveryBlockers(state: RunState): CheckResult[] {
  return unaccepted(state, liveChecks(state));
}

/**
 * Returns the checks of one asset that block its delivery, by the same rule as
 * `deliveryBlockers` (a `fail`, or a `not_run` the user has not accepted at the final gate),
 * whether or not the asset counts as shipping: a file handed to a platform ships from that
 * moment, so its source must be clean even when it is no take or version.
 */
export function assetBlockers(state: RunState, asset: string): CheckResult[] {
  return unaccepted(
    state,
    Object.values(state.checks).filter((check) => check.asset === asset),
  );
}

// The checks among `checks` that failed, or did not run and were not accepted after their result.
function unaccepted(state: RunState, checks: readonly CheckResult[]): CheckResult[] {
  const mode = effectiveGateMode(state, 'final');
  const acceptances = state.resolvedGates
    .filter(
      (resolved) =>
        resolved.gate === 'final' &&
        resolved.answer === ACCEPT_NOT_RUN &&
        countsAsAnswer(resolved, mode),
    )
    .map((resolved) => resolved.index);
  const lastAcceptance = acceptances.length === 0 ? -1 : Math.max(...acceptances);
  return checks.filter(
    (check) =>
      check.verdict === 'fail' || (check.verdict === 'not_run' && check.index > lastAcceptance),
  );
}

/**
 * The checks of the run that still count: those on the run as a whole (no asset), and those on
 * an asset that can ship and is not rejected: a picked asset (with or without a slot), a take of
 * a slot (`asset.add --slot`), a version of a deliverable (`version.add`) or a delivered platform
 * file (`asset.add` with `deliver`, from `deliver.platform`). A check on any other
 * asset (a source, a probe report, a transcript that is not picked) is information only: it
 * shows in the status, but neither blocks delivery nor
 * counts as the review. A rejected asset is not delivered, so its checks do not count either.
 */
export function liveChecks(state: RunState): CheckResult[] {
  const shipping = new Set([
    // From the statuses, not the derived `picked`, so the rule holds in the middle of a fold.
    ...Object.keys(state.assets).filter((id) => state.assets[id] === 'picked'),
    ...Object.values(state.slots).flat(),
    ...Object.values(state.versions)
      .flat()
      .map((entry) => entry.asset),
    ...state.deliveries.map((entry) => entry.asset),
  ]);
  return Object.values(state.checks).filter(
    (check) =>
      check.asset === undefined ||
      (shipping.has(check.asset) && state.assets[check.asset] !== 'rejected'),
  );
}

/**
 * Returns the id of the latest check of the run with the same asset, kind and name, or undefined
 * when there is none. A check run again records its new result under this id, so the new verdict
 * replaces the old one (a failed check can be cleared).
 */
export function checkIdFor(
  state: RunState,
  identity: Pick<CheckResult, 'asset' | 'kind' | 'name'>,
): string | undefined {
  const same = Object.values(state.checks).filter(
    (check) =>
      check.asset === identity.asset &&
      check.kind === identity.kind &&
      check.name === identity.name,
  );
  return same.sort((a, b) => b.index - a.index)[0]?.id;
}

/**
 * The command that records a new result of a check under its id.
 */
export function recheckCommand(check: Pick<CheckResult, 'id' | 'asset' | 'kind' | 'name'>): string {
  return `mycs check record --id ${check.id} --asset ${check.asset ?? '<id>'} --kind ${check.kind} --name ${check.name} --verdict pass|fail|not_run`;
}

/**
 * Returns the answers of a gate the agent opens: the given options, plus `accept-not-run` at the
 * `final` gate while a check that did not run blocks delivery, so the user can accept it there.
 */
export function gateOptions(state: RunState, gate: Gate, options: readonly string[]): string[] {
  const notRun = deliveryBlockers(state).some((check) => check.verdict === 'not_run');
  if (gate !== 'final' || !notRun || options.includes(ACCEPT_NOT_RUN)) return [...options];
  // An empty list means "approve only"; keep approve when accept-not-run is added.
  const base = options.length === 0 ? [APPROVE] : options;
  return [...base, ACCEPT_NOT_RUN];
}

/**
 * The answer to a request to open the final gate or end the run: go on, or a `review_missing`
 * refusal.
 */
export type ReviewDecision = { ok: true } | { ok: false; code: 'review_missing'; message: string };

/**
 * The steps that need an independent review on a `standard` or `full` run, with the words the
 * refusal uses for them.
 */
const REVIEWED_STEPS = {
  'final-gate': { before: 'the final gate', retry: 'open the final gate again' },
  end: { before: 'the run can end', retry: 'end the run again' },
} as const;

/**
 * Decides whether the final gate may open or the run may end. A `standard` or `full` run needs
 * an independent review first: a `reviewed` check of the run, with any verdict, on a picked
 * asset, a take or a version that is not rejected, or on no asset (see `liveChecks`). A `not_run` review counts as
 * there, and then blocks delivery until the user accepts it (see `deliveryBlockers`). Both steps
 * check it, so skipping the final gate cannot skip the review.
 */
export function checkReview(state: RunState, step: keyof typeof REVIEWED_STEPS): ReviewDecision {
  if (state.size !== 'standard' && state.size !== 'full') return { ok: true };
  /*
   * A review of a rejected asset, or of an asset that does not ship (a source), does not count:
   * the asset that ships was never reviewed.
   */
  if (liveChecks(state).some((check) => check.kind === 'reviewed')) return { ok: true };
  const { before, retry } = REVIEWED_STEPS[step];
  // Name the picked assets, the likely subjects of the review, so the command can be run as is.
  const asset = state.picked.length === 1 ? state.picked[0] : '<id>';
  const picked = state.picked.length > 1 ? ` (picked assets: ${state.picked.join(', ')})` : '';
  return {
    ok: false,
    code: 'review_missing',
    message: `A ${state.size} run needs an independent review before ${before}. Record it, also when the review could not run: mycs check record --asset ${asset} --kind reviewed --name reviewer --verdict pass|fail|not_run${picked}, on the picked asset, take or version that ships (a review of a source that is not picked does not count), then ${retry}.`,
  };
}

/**
 * The answer to a request to end the run: go on, or a `delivery_blocked` refusal whose message
 * names the blocking checks and the steps that unblock them.
 */
export type DeliveryDecision =
  { ok: true } | { ok: false; code: 'delivery_blocked'; message: string };

/**
 * What a delivery decision is for, with the words the refusal uses for it.
 */
const DELIVERY_STEPS = {
  end: 'the run cannot end',
  deliver: 'no file can be delivered',
  upload: 'no file can be uploaded',
} as const;

// The step before an answer at the final gate when that gate is `auto`, so it asks nobody.
function finalAskFirst(state: RunState): string {
  return effectiveGateMode(state, 'final') === 'auto'
    ? 'the final gate is auto, so the user sets it to ask first (mycs gates set --gate final --mode ask --by user), then '
    : '';
}

/**
 * Decides whether the run may end (`end`) or a file may be delivered (`deliver`, by
 * `deliver.platform` or `deliver.file`): not while a check blocks delivery (see
 * `deliveryBlockers`).
 */
export function checkDelivery(
  state: RunState,
  step: keyof typeof DELIVERY_STEPS = 'end',
): DeliveryDecision {
  const blockers = deliveryBlockers(state);
  if (blockers.length === 0) return { ok: true };
  const names = blockers.map((check) => `${check.name} ${check.id} (${check.verdict})`).join(', ');
  const sentences = [
    `Checks block delivery, so ${DELIVERY_STEPS[step]}: ${names}.`,
    `To unblock: fix what a check found, run it again and record the new result under its id: ${blockers.map(recheckCommand).join('; ')}.`,
    'Checks on a rejected asset do not block (mycs asset status <asset_id> reject); only checks on a picked asset, a take (--slot), a version or the run do.',
  ];
  if (blockers.some((check) => check.verdict === 'not_run')) {
    sentences.push(
      `To deliver without the checks that did not run, ${finalAskFirst(state)}open the final gate (mycs gate open final --title <question>) and the user answers ${ACCEPT_NOT_RUN} (mycs gate resolve final ${ACCEPT_NOT_RUN} --by user).`,
    );
  }
  sentences.push(
    'To quit without delivery, ask the user: only the user stops a run (mycs stop --by user).',
  );
  return { ok: false, code: 'delivery_blocked', message: sentences.join(' ') };
}

/**
 * The answer to a request to deliver a file or end the run: go on, or a `final_missing` or
 * `final_stale` refusal.
 */
export type FinalDecision =
  { ok: true } | { ok: false; code: 'final_missing' | 'final_stale'; message: string };

/**
 * Returns what the run holds now, as a pass of the final gate binds it: every asset, the asset of
 * every version and every take, and the picked assets. The projection stores it on each passing
 * `final` answer. It reads only fields the projection writes event by event (`assets`, not the
 * derived `picked`), so it is right in the middle of a fold.
 */
export function finalBinding(state: RunState): FinalBinding {
  const ids = Object.keys(state.assets);
  return {
    assets: ids,
    versions: Object.values(state.versions)
      .flat()
      .map((entry) => entry.asset),
    takes: Object.values(state.slots).flat(),
    picked: ids.filter((id) => state.assets[id] === 'picked'),
    checks: Object.fromEntries(
      boundChecks(state).map((check) => [check.id, check.verdict] as const),
    ),
    hashes: { ...state.assetHashes },
  };
}

/**
 * The file hash an asset must have to ship: the hash in the final pass's binding when the final
 * gate binds one, else the hash of its `asset.add` event, else (a log from before the event held
 * a hash) `recorded`, the hash in its asset record. Both of the first two come from the event
 * log, so a rewritten `assets.jsonl` does not change them.
 */
export function shippingHash(state: RunState, asset: string, recorded: string): string {
  return finalPass(state)?.binding?.hashes[asset] ?? state.assetHashes[asset] ?? recorded;
}

/*
 * The checks a pass of the final gate binds: the checks that count (`liveChecks`), without the
 * checks of the delivered files. A delivered file is made after the pass, by the delivery itself,
 * and ships only when its own checks pass (see `deliver.platform`), so its checks are no change
 * the user must see.
 */
function boundChecks(state: RunState): CheckResult[] {
  const delivered = new Set(state.deliveries.map((entry) => entry.asset));
  return liveChecks(state).filter(
    (check) => check.asset === undefined || !delivered.has(check.asset),
  );
}

// The user's answer that passes the final gate now, when the gate asks; else undefined.
function finalPass(state: RunState): ResolvedGate | undefined {
  const mode = effectiveGateMode(state, 'final');
  if (mode !== 'ask' || !isGatePassed(state, 'final')) return undefined;
  return state.resolvedGates.findLast(
    (resolved) => resolved.gate === 'final' && countsAsAnswer(resolved, mode),
  );
}

// One change since the final pass: the asset it is about, and the words for it.
interface FinalChange {
  asset: string;
  text: string;
}

/*
 * The changes since the user's pass of the final gate, with the asset each one is about. The pass
 * binds what the user saw (`finalBinding` at the answer): a new version, a new take in a slot or
 * a newly picked asset is something the user never saw, so the pass no longer covers what ships.
 */
function changesSincePass(state: RunState, seen: FinalBinding): FinalChange[] {
  const changes: FinalChange[] = [];
  for (const [deliverable, entries] of Object.entries(state.versions)) {
    for (const { asset, version } of entries) {
      if (!seen.versions.includes(asset)) {
        changes.push({ asset, text: `${deliverable} v${version} (${asset}) was added` });
      }
    }
  }
  for (const [slot, takes] of Object.entries(state.slots)) {
    for (const asset of takes) {
      if (!seen.takes.includes(asset)) {
        changes.push({ asset, text: `a new take in ${slot} (${asset}) was added` });
      }
    }
  }
  for (const asset of finalBinding(state).picked) {
    if (!seen.picked.includes(asset)) changes.push({ asset, text: `${asset} was picked` });
  }
  /*
   * A check verdict the user did not see. The agent may record any verdict, also `pass` on a
   * `reviewed` check or on a check the user accepted as not run: the CLI cannot tell a real run
   * of a check from a made-up result, and refusing it would block the honest path (fix, run the
   * check again, record the pass). So the rule does not judge who records a verdict; it makes the
   * user see every new verdict on what ships before it ships: the changed verdict makes the pass
   * stale, and the user answers the final gate again on the new result.
   */
  // The checks of a new version, take or pick are part of that change: name the asset once.
  const named = new Set(changes.map((change) => change.asset));
  for (const check of boundChecks(state)) {
    const before = seen.checks[check.id];
    if (before === check.verdict || (check.asset !== undefined && named.has(check.asset))) {
      continue;
    }
    const subject = `check ${check.name} ${check.id} on ${check.asset ?? 'the run'}`;
    changes.push({
      asset: check.asset ?? check.id,
      text:
        before === undefined
          ? `${subject} was recorded (${check.verdict})`
          : `${subject} went from ${before} to ${check.verdict}`,
    });
  }
  return changes;
}

/**
 * Lists what changed in the run since the user passed the final gate, in words; empty when the
 * final gate does not ask, has not passed, or nothing changed. A change makes the pass stale:
 * `checkFinalGate` then refuses with `final_stale`, and the page shows the final gate waiting.
 */
export function finalPassChanges(state: RunState): string[] {
  const seen = finalPass(state)?.binding;
  return seen === undefined ? [] : changesSincePass(state, seen).map((change) => change.text);
}

/**
 * Lists, in words, what changed in what ships (versions, takes, picks, check verdicts) between
 * an earlier state of the run (`shown`, such as the state the page showed) and `state`; empty
 * when nothing did. The same comparison as a stale final pass (`finalPassChanges`).
 */
export function changesAfter(state: RunState, shown: RunState): string[] {
  return changesSincePass(state, finalBinding(shown)).map((change) => change.text);
}

/**
 * Lists the assets added to the run after the user passed the final gate that a delivery may not
 * read until the user passes it again (see `checkFinalGate`): every asset that was not in the run
 * at the pass, except the delivered files. Empty when there is no pass that binds.
 */
export function addedSincePass(state: RunState): string[] {
  const seen = finalPass(state)?.binding;
  if (seen === undefined) return [];
  const delivered = new Set(state.deliveries.map((entry) => entry.asset));
  return Object.keys(state.assets).filter(
    (asset) => !seen.assets.includes(asset) && !delivered.has(asset),
  );
}

/**
 * The steps that need the user's answer at the final gate, with the words the refusal uses.
 */
const FINAL_STEPS = {
  end: { what: 'the run cannot end', retry: 'end the run again (mycs end)' },
  deliver: {
    what: 'no file can be delivered',
    retry: 'run the delivery (deliver.platform or deliver.file) again',
  },
  upload: { what: 'no file can be uploaded', retry: 'run mycs upload again' },
} as const;

/**
 * The assets a delivery reads, for the final gate's binding.
 */
export interface FinalDelivery {
  /**
   * The asset that ships: the source of a delivery, or the video of subtitles. The user passed
   * the versions, takes and picks of the run, so it must be one of them at the pass.
   */
  ships?: string;
  /**
   * Every other asset the delivery reads, such as the transcript of subtitles: what it ships is
   * made from them, so each must have been in the run at the pass (its file unchanged since is
   * the `asset_changed` rule's). They need not be picked: a transcript's own checks (how much of
   * its source has speech) say nothing about the subtitles, whose own checks do.
   */
  inputs?: readonly string[];
}

// What a delivery reads that the user's pass does not cover, as changes of the pass.
function deliveryChanges(
  seen: FinalBinding,
  delivery: FinalDelivery,
  changes: readonly FinalChange[],
): FinalChange[] {
  const named = (asset: string) => changes.some((change) => change.asset === asset);
  const added = (delivery.inputs ?? [])
    .filter((asset) => asset !== delivery.ships && !named(asset) && !seen.assets.includes(asset))
    .map((asset) => ({ asset, text: `${asset}, an input of the delivery, was added` }));
  const { ships } = delivery;
  if (ships === undefined || named(ships)) return added;
  if (!seen.assets.includes(ships)) {
    return [{ asset: ships, text: `${ships}, the file to deliver, was added` }, ...added];
  }
  const passed = [...seen.versions, ...seen.takes, ...seen.picked];
  if (passed.includes(ships)) return added;
  return [
    ...added,
    {
      asset: ships,
      text: `${ships}, the file to deliver, was not a version, take or pick when the user passed the final gate (it was only in the run: pick it with mycs asset status ${ships} pick, or record it as a version, before you open the gate)`,
    },
  ];
}

/**
 * Decides whether a file may be delivered or the run may end: when the `final` gate
 * asks the user (Steer and Checkpoints), the user must have passed it (`approve`, another option
 * or `accept-not-run`; see `isGatePassed`), else `final_missing`. The pass covers only what the
 * user saw: after a change since the answer (see `finalPassChanges`), or for a delivery whose
 * file is not one the user passed (see `deliveryChanges`), the refusal is `final_stale`, and the
 * user passes the gate again on the run as it is now. With the final gate `auto`, the run needs
 * no answer. A final gate that is open and waits is the `gate_open` rule's (see
 * `checkEventHold`).
 */
export function checkFinalGate(
  state: RunState,
  step: keyof typeof FINAL_STEPS,
  delivery?: FinalDelivery,
): FinalDecision {
  const mode = effectiveGateMode(state, 'final');
  if (mode !== 'ask') return { ok: true };
  const { what, retry } = FINAL_STEPS[step];
  const seen = finalPass(state)?.binding;
  if (seen !== undefined) {
    const changes = changesSincePass(state, seen);
    if (delivery !== undefined) changes.push(...deliveryChanges(seen, delivery, changes));
    if (changes.length === 0) return { ok: true };
    const list = changes.map((change) => change.text).join('; ');
    return {
      ok: false,
      code: 'final_stale',
      message: `The user passed the final gate, but the run changed after that answer: ${list}. The user has not seen it, so ${what}. To unblock: open the final gate again so the user sees the run as it is now (mycs gate open final --title <question>), wait for the user (mycs wait, or relay their answer: mycs gate resolve final approve --by user), then ${retry}.`,
    };
  }
  if (isGatePassed(state, 'final')) return { ok: true };
  const latest = state.resolvedGates.findLast(
    (resolved) => resolved.gate === 'final' && countsAsAnswer(resolved, mode),
  );
  const ask =
    'open the final gate (mycs gate open final --title <question>), wait for the user (mycs wait, or relay their answer: mycs gate resolve final approve --by user)';
  const message =
    latest === undefined
      ? `The final gate asks the user, and the user has not answered it, so ${what}. To unblock: ${ask}, then ${retry}.`
      : `The user answered ${latest.answer} at the final gate, so ${what}. To unblock: do what the answer asks, ${ask}, then ${retry}.`;
  return { ok: false, code: 'final_missing', message };
}

/**
 * The answer to a delivery whose target file in `deliver/` exists: replace it (the earlier file
 * moves to `deliver/superseded/`), or an `already_delivered` refusal.
 */
export type RedeliveryDecision =
  { ok: true } | { ok: false; code: 'already_delivered'; message: string };

/**
 * What a delivery to a taken name may replace.
 */
export interface Redelivery {
  /**
   * The target path, `deliver/<platform>/<deliverable><ext>`.
   */
  target: string;
  /**
   * The current delivery of the run whose file is at the target; undefined when no delivery of
   * this run made it (another run's delivery, or a file put there by hand).
   */
  earlier: DeliveryEntry | undefined;
  /**
   * The asset the new delivery ships (its `--source`); undefined for the rights log.
   */
  source: string | undefined;
  /**
   * The parents of an asset, from its record.
   */
  parentsOf: (asset: string) => readonly string[];
}

/**
 * Decides whether a delivery may replace the file of an earlier delivery at the same path. A
 * studio ships a newer approved version after a review round, so the answer is yes in two cases:
 *
 * - The source is a later version of the same deliverable as the earlier file's source, or a file
 *   made from one (its crop, its JPEG; see `versionBehind`), and the user passed that version at
 *   the final gate: it is in the binding of the pass that covers the run now. A free run whose
 *   final gate is `auto` needs no pass.
 * - The rights log, when the current deliveries are not the ones the earlier log lists (its
 *   parents): the rights log is about what the client gets.
 *
 * Every other case is refused with `already_delivered`: a file that no delivery of this run
 * made, a source that is no version, the same version again, an older version, a version of
 * another deliverable, or a version the user did not pass at the final gate. The message names
 * the step that unblocks it.
 */
export function checkRedelivery(state: RunState, redelivery: Redelivery): RedeliveryDecision {
  const { target, earlier, source, parentsOf } = redelivery;
  const refuse = (why: string, unblock: string): RedeliveryDecision => ({
    ok: false,
    code: 'already_delivered',
    message: `${target} exists: ${why}. A delivered file is replaced only by a later version of its deliverable that the user passed at the final gate. To unblock: ${unblock}.`,
  });
  const otherName = 'or deliver it under another --deliverable name';
  if (earlier === undefined) {
    return refuse(
      'no delivery of this run made it (a file of another run, or one put there by hand)',
      `leave it, and deliver under another --deliverable name`,
    );
  }
  if (source === undefined) {
    const listed = new Set(parentsOf(earlier.asset));
    const now = currentDeliveries(state)
      .filter((entry) => entry.platform !== earlier.platform)
      .map((entry) => entry.asset);
    const same = now.length === listed.size && now.every((asset) => listed.has(asset));
    if (!same) return { ok: true };
    return refuse(
      `it already lists the current deliveries`,
      'deliver the rights log again only after a delivery changed',
    );
  }
  const made = versionBehind(state, source, parentsOf);
  if (made === null) {
    return refuse(
      `${source} is no version of a deliverable`,
      `record it as a version (mycs version add <deliverable> --asset ${source}), let the user pass it at the final gate, then deliver again, ${otherName}`,
    );
  }
  if (state.assets[made.asset] === 'rejected') {
    return refuse(
      `${made.deliverable} v${made.version}, which ${source} was made from, is rejected`,
      'make the next version, then deliver that one or a file made from it',
    );
  }
  const versions = parentsOf(earlier.asset).flatMap((asset) => {
    const old = versionBehind(state, asset, parentsOf);
    return old?.deliverable === made.deliverable ? [old.version] : [];
  });
  if (versions.length === 0) {
    return refuse(
      `it is the file of another deliverable, not of ${made.deliverable}`,
      `deliver ${made.deliverable} v${made.version} under its own --deliverable name`,
    );
  }
  const delivered = Math.max(...versions);
  if (made.version === delivered) {
    return refuse(
      `it is ${made.deliverable} v${made.version} already`,
      'nothing: that version is delivered; to ship a change, make the next version and let the user pass it at the final gate',
    );
  }
  if (made.version < delivered) {
    return refuse(
      `it holds ${made.deliverable} v${delivered}, a later version than v${made.version}`,
      `deliver v${delivered} or a later version, ${otherName}`,
    );
  }
  const needsPass = !isFreeRun(state) || effectiveGateMode(state, 'final') === 'ask';
  if (needsPass && finalPass(state)?.binding?.versions.includes(made.asset) !== true) {
    return refuse(
      `the user has not passed ${made.deliverable} v${made.version} at the final gate`,
      'open the final gate (mycs gate open final --title <question>), wait for the user (mycs wait, or relay their answer: mycs gate resolve final approve --by user; when the final gate is auto, the user sets it to ask first: mycs gates set --gate final --mode ask --by user), then deliver again',
    );
  }
  return { ok: true };
}

/**
 * Decides whether one asset may be delivered: not when it is rejected, and not
 * while one of its own checks blocks (see `assetBlockers`). Rejecting an asset takes its checks
 * out of the run's blockers, so this rule keeps a rejected or failed asset from shipping anyway.
 */
export function checkSourceDelivery(state: RunState, asset: string): DeliveryDecision {
  if (state.assets[asset] === 'rejected') {
    return {
      ok: false,
      code: 'delivery_blocked',
      message: `${asset} is rejected, and a rejected asset cannot be delivered. Fix what its checks found and make a new take or version, then deliver that.`,
    };
  }
  const blockers = assetBlockers(state, asset);
  if (blockers.length === 0) return { ok: true };
  const names = blockers.map((check) => `${check.name} ${check.id} (${check.verdict})`).join(', ');
  const sentences = [
    `Checks on ${asset} block its delivery: ${names}.`,
    `To unblock: fix what a check found, run it again and record the new result under its id (${blockers.map(recheckCommand).join('; ')}), or make a new take or version and deliver that. A rejected asset cannot be delivered.`,
  ];
  if (blockers.some((check) => check.verdict === 'not_run')) {
    sentences.push(
      `To deliver without the checks that did not run, ${finalAskFirst(state)}the user answers ${ACCEPT_NOT_RUN} at the final gate (mycs gate resolve final ${ACCEPT_NOT_RUN} --by user).`,
    );
  }
  return { ok: false, code: 'delivery_blocked', message: sentences.join(' ') };
}
