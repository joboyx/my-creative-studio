import { sumSpend, usdText } from './money.js';
import { AGENT_RUN_TERMS, hasAuthority } from './rules/authority.js';
import { openUserNotes, versionOf } from './review.js';
import { finalBinding } from './rules/delivery.js';
import {
  AUTO,
  NOTES,
  expireFreePasses,
  expireReopenedPasses,
  isPassingAnswer,
} from './rules/gates.js';
import {
  type BrokenWork,
  type DocState,
  type FeedItem,
  type LockedPlan,
  type PlanRow,
  type NoteAnswer,
  type NoteState,
  type OpenGate,
  type PromiseLock,
  type ResolvedGate,
  type RunState,
  type SpendCall,
  type WorkState,
  brokenText,
  deliveredWords,
  emptyRunState,
  platformNames,
  workText,
} from './run-state.js';
import {
  type AnswerChannel,
  type CheckVerdict,
  type EventDataOf,
  type KnownEvent,
  type Stage,
  type StudioEvent,
  isKnownEvent,
} from './schema/event.js';
import { briefBody, rowLength, storyboardBody } from './schema/blocks.js';

const STAGE_NAMES: Record<Stage, string> = {
  W0: 'Brief',
  W1: 'Concept',
  W2: 'Pre-production',
  W3: 'Production',
  W4: 'Post',
  W5: 'Review rounds',
  W6: 'Delivery',
  W7: 'Wrap',
};

/**
 * Applies one event to a run state and returns the new state. The input state is not changed.
 * An unknown event type only counts in `unknownEvents`.
 */
export function apply(state: RunState, event: StudioEvent): RunState {
  const draft = structuredClone(state);
  step(draft, event);
  derive(draft);
  return draft;
}

/**
 * Folds events into a run state. With `runId`, only the events of that run count. The result is
 * the same as `apply` event by event, but it takes time linear in the number of events: one
 * draft state is changed in place and the derived totals are computed once at the end.
 */
export function fold(events: readonly StudioEvent[], runId?: string): RunState {
  return foldInto(emptyRunState(), events, runId);
}

/**
 * Goes on with a fold, in place: `foldInto(fold(a, run), b, run)` equals `fold([...a, ...b],
 * run)`, also when the state went through JSON in between (the fold cache keeps it in a file). It
 * changes and returns `draft`, so a caller that keeps the old state passes a copy. `step` reads
 * only the fields that `derive` does not write, so a derived state can go on folding.
 */
export function foldInto(
  draft: RunState,
  events: readonly StudioEvent[],
  runId?: string,
): RunState {
  for (const event of events) {
    if (runId === undefined || event.run === runId) step(draft, event);
  }
  derive(draft);
  return draft;
}

/**
 * The run state after the first `n` events of the log: the scrubber shows the run at a past event.
 */
export function stateAt(events: readonly StudioEvent[], n: number, runId?: string): RunState {
  return fold(events.slice(0, n), runId);
}

/*
 * Changes the draft for one event, in place. The totals that depend on many entries (picked and
 * rejected assets, check counts, spend sums) are left to `derive`.
 */
function step(draft: RunState, event: StudioEvent): void {
  draft.run ??= event.run;
  draft.lastIndex += 1;
  draft.lastEventId = event.id;
  if (!isKnownEvent(event)) {
    draft.unknownEvents += 1;
    return;
  }
  const known = withAuthority(draft, event);
  if (known === null) return;
  // The feed text reads the state before the event (an open gate's title, the promise before).
  const text = feedText(known, draft);
  const named = namedText(known, draft);
  const why = whyText(known, draft);
  applyKnown(draft, known);
  if (text === null) return;
  const item: FeedItem = { at: event.at, by: event.by, kind: event.type, text };
  if (named !== null) item.named = named;
  if (why !== undefined) item.why = why;
  draft.feed.push(item);
}

/*
 * The line under a feed line: why the agent said it, or why nothing came of the step it leaves.
 */
function whyText(event: KnownEvent, before: RunState): string | undefined {
  if (event.type === 'say') return event.data.why;
  if (event.type !== 'stage.enter' || event.data.nothing_to_show === undefined) return undefined;
  const step = before.step === null ? 'the last step' : `“${before.step.name}”`;
  return `Nothing to show from ${step}: ${event.data.nothing_to_show}`;
}

/*
 * An agent-authored event that needs the user (see rules/authority.ts) does not count: it is
 * skipped, and a `run.start` gets the strict terms instead of its own preset and budget. The CLI
 * refuses such events; this catches one that reached the log another way. A `run.stop` always
 * counts: a log from before a stop needed the user can hold an agent stop, and dropping it would
 * reopen the stopped run and its spend. Only the write rule refuses a new agent stop.
 */
function withAuthority(draft: RunState, event: KnownEvent): KnownEvent | null {
  if (event.type === 'run.stop' || hasAuthority(draft, event)) return event;
  if (event.type === 'run.start') return { ...event, data: { ...event.data, ...AGENT_RUN_TERMS } };
  return null;
}

function derive(draft: RunState): void {
  const ids = Object.keys(draft.assets);
  draft.picked = ids.filter((id) => draft.assets[id] === 'picked');
  draft.rejected = ids.filter((id) => draft.assets[id] === 'rejected');
  const counts: Record<CheckVerdict, number> = { pass: 0, fail: 0, not_run: 0 };
  for (const check of Object.values(draft.checks)) counts[check.verdict] += 1;
  draft.checkCounts = counts;
  draft.spend = { ...sumSpend(Object.values(draft.spend.byCall)), byCall: draft.spend.byCall };
}

/*
 * A `run.reopen` counts only on a run that ended, for a note of the user that waits for its answer.
 * A stop is final, so a stopped run never goes on.
 */
function canReopen(state: RunState, note: string): boolean {
  return state.ended && !state.stopped && openUserNotes(state).some((open) => open.note === note);
}

function applyKnown(draft: RunState, event: KnownEvent): void {
  // The 0-based index of this event in the run; `step` has already counted it.
  const index = draft.lastIndex;
  switch (event.type) {
    case 'run.start':
      draft.title = event.data.title;
      draft.size = event.data.size;
      draft.budgetUsd = event.data.budget_hidden === true ? null : event.data.budget_usd;
      draft.workflow = event.data.workflow ?? null;
      draft.partName = event.data.part_name ?? null;
      draft.gates = { preset: event.data.gates, modes: {} };
      return;
    case 'budget.set':
      expireFreePasses(draft, event.data.usd);
      draft.budgetUsd = event.data.usd;
      return;
    case 'stage.enter': {
      const { stage, name, expect } = event.data;
      // Entering the stage again does not take back what was shown in it.
      if (stage !== draft.stage) draft.stageShown = false;
      draft.stage = stage;
      draft.stages.push(stage);
      draft.step =
        name === undefined ? null : { name, ...(expect === undefined ? {} : { expect }) };
      return;
    }
    case 'run.pause':
      // The user's pause holds the most (`checkEventHold`), so it takes over from any other.
      if (!draft.paused || draft.pausedBy === 'agent' || event.by === 'user') {
        draft.pausedBy = event.by;
      }
      draft.paused = true;
      return;
    case 'run.resume':
      draft.paused = false;
      draft.pausedBy = null;
      return;
    case 'run.stop':
      draft.stopped = true;
      // A stopped run waits for nobody, as an ended one: its open gates close unanswered.
      draft.openGates = [];
      draft.work = {};
      return;
    case 'run.end':
      draft.ended = true;
      draft.endedIntermediates = Object.keys(draft.previewHashes);
      draft.reopened = null;
      /*
       * An ended run waits for nobody. The CLI refuses the end while a gate waits, but a log
       * written before that rule can hold an open gate and an end: the gate closes unanswered
       * (it is in neither list), so no page or status offers an answer on an ended run. Work
       * that is still open closes too: an ended run never shows live work.
       */
      draft.openGates = [];
      draft.work = {};
      return;
    case 'run.reopen':
      if (!canReopen(draft, event.data.note)) return;
      draft.ended = false;
      draft.reopened = { note: event.data.note, at: event.at };
      expireReopenedPasses(draft);
      return;
    case 'gate.open': {
      const open: OpenGate = { ...event.data, at: event.at, stage: draft.stage };
      // Opening a gate that is already open replaces it: one gate name waits for one answer.
      draft.openGates = draft.openGates.filter((g) => g.gate !== open.gate);
      draft.openGates.push(open);
      return;
    }
    case 'gate.resolve': {
      const { gate, answer, note, via } = event.data;
      const open = draft.openGates.find((g) => g.gate === gate);
      const resolved: ResolvedGate = {
        gate,
        title: open?.title ?? null,
        answer,
        by: event.by,
        at: event.at,
        index,
        stage: open?.stage ?? draft.stage,
      };
      if (note !== undefined) resolved.note = note;
      if (via !== undefined) resolved.via = via;
      // A pass of the final gate covers what the run holds now: the user saw that, and no more.
      if (gate === 'final' && isPassingAnswer(answer)) resolved.binding = finalBinding(draft);
      draft.openGates = draft.openGates.filter((g) => g.gate !== gate);
      draft.resolvedGates.push(resolved);
      // `withAuthority` already dropped an agent answer at an ask gate, so every answer here counts.
      if (gate === 'final' && answer === NOTES) draft.reviewRound += 1;
      if (gate === 'storyboard' && isPassingAnswer(answer)) {
        draft.plan = lockedPlan(draft, event.at, index);
      }
      return;
    }
    case 'gates.set':
      // A preset sets every gate, so it replaces the gates the user set one by one.
      if ('preset' in event.data) draft.gates = { preset: event.data.preset, modes: {} };
      else draft.gates.modes[event.data.gate] = event.data.mode;
      return;
    case 'doc.put': {
      const doc: DocState = { ...event.data, by: event.by, at: event.at };
      draft.docs[event.data.id] = doc;
      draft.stageShown = true;
      return;
    }
    case 'say':
    case 'warn':
    case 'share.push':
    case 'upload.start':
      return;
    case 'upload.done':
      draft.uploads.push({ ...event.data, at: event.at });
      return;
    case 'promise.lock': {
      const terms = promiseTerms(event.data);
      // The projection only records a swap; the rules decide what a swap stops or re-opens.
      if (isSwap(draft.promise, terms)) {
        draft.promiseSwaps += 1;
        draft.lastSwapIndex = index;
      }
      draft.promise = { ...terms, at: event.at, index };
      return;
    }
    case 'asset.add': {
      const { asset, slot, deliver, hash, preview_hash, supersedes } = event.data;
      draft.assets[asset] = 'draft';
      // The first hash of an asset holds: a later asset.add cannot name another file.
      if (hash !== undefined) draft.assetHashes[asset] ??= hash;
      if (preview_hash !== undefined) draft.previewHashes[asset] ??= preview_hash;
      if (slot !== undefined || deliver !== undefined) draft.stageShown = true;
      if (slot !== undefined) {
        (draft.slots[slot] ??= []).push(asset);
        settleBroken(draft, slot);
      }
      if (deliver === undefined) return;
      settleBroken(draft, deliver.deliverable);
      // A log from before the list holds one object (legacy form).
      const replaced =
        supersedes === undefined ? [] : Array.isArray(supersedes) ? supersedes : [supersedes];
      for (const moved of replaced) {
        const earlier = draft.deliveries.find(
          (entry) => entry.asset === moved.asset && entry.superseded === undefined,
        );
        if (earlier !== undefined) {
          earlier.superseded = { by: asset, path: moved.path, at: event.at };
        }
      }
      draft.deliveries.push({ asset, ...deliver, at: event.at });
      return;
    }
    case 'asset.status':
      draft.assets[event.data.asset] = event.data.status;
      return;
    case 'version.add': {
      const { deliverable, version, asset } = event.data;
      (draft.versions[deliverable] ??= []).push({ version, asset, at: event.at });
      draft.stageShown = true;
      settleBroken(draft, deliverable);
      return;
    }
    case 'check':
      draft.checks[event.data.id] = { ...event.data, at: event.at, index };
      return;
    case 'spend.reserve': {
      const { call, provider, model, usd, owner } = event.data;
      const entry: SpendCall = { provider, reservedUsd: usd, settledUsd: null, state: 'reserved' };
      if (model !== undefined) entry.model = model;
      if (owner !== undefined) entry.owner = { ...owner };
      draft.spend.byCall[call] = entry;
      return;
    }
    case 'spend.settle': {
      const { call, usd, basis } = event.data;
      const before = draft.spend.byCall[call] ?? { provider: null, reservedUsd: 0 };
      const entry: SpendCall = { ...before, settledUsd: usd, state: 'settled' };
      // A settlement replaces the basis of an earlier one on the same call.
      delete entry.basis;
      if (basis !== undefined) entry.basis = basis;
      draft.spend.byCall[call] = entry;
      return;
    }
    case 'spend.release': {
      const before = draft.spend.byCall[event.data.call];
      // The log does not check references, so a release can name a call with no reservation.
      if (before === undefined) return;
      draft.spend.byCall[event.data.call] = { ...before, state: 'released' };
      return;
    }
    case 'note.add': {
      const { note, asset, at_s, end_s, region, text } = event.data;
      const entry: NoteState = {
        note,
        text,
        by: event.by,
        at: event.at,
        round: draft.reviewRound,
        answers: [],
      };
      if (asset !== undefined) entry.asset = asset;
      if (at_s !== undefined) entry.atS = at_s;
      if (end_s !== undefined) entry.endS = end_s;
      if (region !== undefined) entry.region = region;
      draft.notes[note] = entry;
      return;
    }
    case 'note.answer': {
      // The log does not check references: an answer to a missing note shows only in the feed.
      const target = draft.notes[event.data.note];
      if (target === undefined) return;
      const answer: NoteAnswer = { text: event.data.text, by: event.by, at: event.at };
      if (event.data.addressed_in !== undefined) {
        answer.addressedIn = event.data.addressed_in;
        target.addressedIn = event.data.addressed_in;
      }
      target.answers.push(answer);
      return;
    }
    case 'lesson.add':
      draft.lessons.push({ ...event.data, by: event.by, at: event.at, promoted: false });
      return;
    case 'lesson.promote':
      for (const lesson of draft.lessons) {
        if (lesson.lesson === event.data.lesson && lesson.layer === 'project') {
          lesson.promoted = true;
        }
      }
      return;
    case 'work.start':
      // A tool that only informs can still run on an ended or stopped run, which shows no live work.
      if (draft.ended || draft.stopped) return;
      draft.work[event.data.work] = { ...event.data, at: event.at };
      settleBroken(draft, event.data.part, event.data.tool);
      return;
    case 'work.end': {
      const { work, outcome, reason } = event.data;
      const open = draft.work[work];
      // The end of work that the run's own end or stop closed.
      if (open === undefined) return;
      delete draft.work[work];
      if (outcome !== 'failed' && outcome !== 'lost') return;
      const broken: BrokenWork = { ...open, outcome, endedAt: event.at, settled: false };
      delete (broken as Partial<WorkState>).owner;
      if (reason !== undefined) broken.reason = reason;
      draft.brokenWork.push(broken);
      return;
    }
    case 'output.show':
      draft.shown.push({ ...event.data, at: event.at, index });
      draft.stageShown = true;
      return;
  }
}

/*
 * Newer work or a newer file for a part came: what broke before it says nothing about the part now.
 * A failure with no part is also settled by a newer run of the same `tool`, whatever its part: the
 * retry often names the part that the failed call left out.
 */
function settleBroken(draft: RunState, part: string | undefined, tool?: string): void {
  for (const broken of draft.brokenWork) {
    const retried = tool !== undefined && broken.part === undefined && broken.tool === tool;
    if (broken.part === part || retried) broken.settled = true;
  }
}

/*
 * The plan the user approves at the storyboard gate: the deliverables of every storyboard block
 * as they are now (the `deliverables` a block names, else each of its rows; a body that does not
 * fit the storyboard schema adds none) and the platform presets of the brief.
 */
function lockedPlan(draft: RunState, at: string, index: number): LockedPlan {
  const docs = Object.values(draft.docs);
  const rows = docs.flatMap((doc): PlanRow[] => {
    if (doc.block !== 'storyboard') return [];
    const body = storyboardBody.safeParse(doc.body);
    if (!body.success) return [];
    if (body.data.deliverables !== undefined) {
      return body.data.deliverables.map((deliverable) => ({
        id: deliverable.id,
        title: deliverable.title,
        lengthS: deliverable.length_s,
        named: true,
      }));
    }
    return body.data.rows.map((row) => {
      const length = rowLength(row);
      return {
        id: row.id,
        title: row.title,
        lengthS: length === null ? null : Number(length.toFixed(3)),
        named: false,
      };
    });
  });
  const brief = docs.findLast((doc) => doc.block === 'brief')?.body;
  const listed =
    typeof brief === 'object' && brief !== null && 'platforms' in brief
      ? briefBody.shape.platforms.safeParse(brief.platforms)
      : null;
  const platforms = listed?.success === true ? (listed.data ?? []) : [];
  return { rows, platforms, at, index };
}

type PromiseTerms = Omit<PromiseLock, 'at' | 'index'>;

function promiseTerms(data: EventDataOf<'promise.lock'>): PromiseTerms {
  const { provider, model, length_s, format, motion } = data;
  return { provider, model, lengthS: length_s, format, motion };
}

function isSwap(before: PromiseLock | null, after: PromiseTerms): boolean {
  if (before === null) return false;
  return (
    before.provider !== after.provider ||
    before.model !== after.model ||
    before.lengthS !== after.lengthS ||
    before.format !== after.format ||
    before.motion !== after.motion
  );
}

function promiseText(lock: EventDataOf<'promise.lock'>): string {
  return `${lock.provider}/${lock.model}, ${lock.length_s} s, ${lock.format}, ${lock.motion}`;
}

/**
 * How a settled amount was found, in the words the feed and the page use.
 */
export const SETTLE_BASIS_TEXT: Record<NonNullable<SpendCall['basis']>, string> = {
  provider: 'provider cost',
  cost_model: 'cost model',
  reserved: 'reserved worst case',
};

/*
 * A check verdict in words, for a reader.
 */
const VERDICT_WORDS: Record<CheckVerdict, string> = {
  pass: 'passed',
  fail: 'failed',
  not_run: 'did not run',
};

/*
 * The measure of a check as ` (metric value, threshold t)`, or nothing when it has none.
 */
function checkMeasure(data: EventDataOf<'check'>): string {
  const { metric, value, threshold } = data;
  if (metric === undefined || value === undefined) return '';
  return ` (${metric} ${value}${threshold === undefined ? '' : `, threshold ${threshold}`})`;
}

/*
 * The name a person knows an asset by: its version (`clip-2 v1`), its take in a slot
 * (`clip-1 take 2`, numbered in the order the takes came), or its delivered file; null for any
 * other asset.
 */
function assetName(state: RunState, asset: string): string | null {
  const version = versionOf(state, asset);
  if (version !== null) return `${version.deliverable} v${version.version}`;
  for (const [slot, takes] of Object.entries(state.slots)) {
    const index = takes.indexOf(asset);
    if (index !== -1) return `${slot} take ${index + 1}`;
  }
  const delivery = state.deliveries.find((entry) => entry.asset === asset);
  return delivery === undefined
    ? null
    : `the ${delivery.deliverable} file, ${deliveredWords(delivery)}`;
}

/*
 * A note named by its first words, as the page quotes it; null for a note the run does not have.
 */
function noteName(state: RunState, note: string): string | null {
  const text = state.notes[note]?.text;
  if (text === undefined) return null;
  return `“${text.length > 40 ? `${text.slice(0, 40).trimEnd()}…` : text}”`;
}

/*
 * The feed line of an event that names an asset or a note, with names in place of the ids
 * (`FeedItem.named`); null when the line names no id or an id has no name.
 */
function namedText(event: KnownEvent, before: RunState): string | null {
  switch (event.type) {
    case 'asset.add': {
      const { slot, deliver } = event.data;
      if (deliver !== undefined) {
        return `${deliver.deliverable} ${deliveredWords(deliver)}`;
      }
      if (slot === undefined) return 'Added a file to the run';
      return `${slot} take ${(before.slots[slot]?.length ?? 0) + 1} added`;
    }
    case 'asset.status': {
      const name = assetName(before, event.data.asset);
      return name === null ? null : `${name} ${event.data.status}`;
    }
    case 'version.add':
      return `${event.data.deliverable} v${event.data.version} added`;
    case 'check': {
      const { name, verdict, asset } = event.data;
      const subject = asset === undefined ? null : assetName(before, asset);
      const on = subject === null ? '' : ` on ${subject}`;
      return `Check ${name} ${VERDICT_WORDS[verdict]}${on}${checkMeasure(event.data)}`;
    }
    case 'note.add': {
      const name = event.data.asset === undefined ? null : assetName(before, event.data.asset);
      return `Note${name === null ? '' : ` on ${name}`}: ${event.data.text}`;
    }
    case 'run.reopen': {
      const name = noteName(before, event.data.note);
      return name === null ? null : `Run reopened for the note ${name}`;
    }
    case 'note.answer': {
      const name = noteName(before, event.data.note);
      if (name === null) return null;
      const addressed =
        event.data.addressed_in === undefined ? '' : ` (addressed in v${event.data.addressed_in})`;
      return `Answer to ${name}${addressed}: ${event.data.text}`;
    }
    case 'upload.start':
    case 'upload.done': {
      const name = assetName(before, event.data.asset);
      if (name === null) return null;
      return event.type === 'upload.start'
        ? `Upload of ${name} to ${event.data.platform} (${event.data.privacy}) started`
        : `Uploaded ${name} to ${event.data.platform}: ${event.data.url}`;
    }
    default:
      return null;
  }
}

/**
 * Says where a gate answer was given, for the feed and the details pane.
 */
export function answerChannelText(via: AnswerChannel): string {
  return via === 'page' ? 'answered on the page' : 'answered from the CLI';
}

function withReason(text: string, reason: string | undefined): string {
  return reason === undefined ? text : `${text}: ${reason}`;
}

/*
 * The feed shows what a person follows: what the agent says, gates, user actions, stage changes,
 * warnings, spend, shares, work that broke, early results, and asset and check summaries. Composed
 * blocks have their own views, and so does the work under way (the Now view).
 */
function feedText(event: KnownEvent, before: RunState): string | null {
  switch (event.type) {
    case 'run.start': {
      const { title, size, budget_usd, budget_hidden, gates } = event.data;
      const budget = budget_hidden === true ? '' : `budget ${usdText(budget_usd)}, `;
      return `Run started: ${title} (${size}, ${budget}gates ${gates})`;
    }
    case 'budget.set':
      return `Budget set to ${usdText(event.data.usd)}`;
    case 'stage.enter':
      return `Entered ${event.data.stage} ${STAGE_NAMES[event.data.stage]}`;
    case 'run.pause':
      return withReason('Paused', event.data.reason);
    case 'run.resume':
      return 'Resumed';
    case 'run.stop':
      return withReason('Stopped', event.data.reason);
    case 'run.end':
      return 'Run ended';
    case 'run.reopen':
      return canReopen(before, event.data.note) ? `Run reopened for note ${event.data.note}` : null;
    case 'warn':
      return `Warning from ${event.data.source}: ${event.data.message}`;
    case 'gate.open':
      return `Waiting at ${event.data.gate}: ${event.data.title}`;
    case 'gate.resolve': {
      if (event.data.answer === AUTO) return `Auto-approved ${event.data.gate}`;
      const title = before.openGates.find((g) => g.gate === event.data.gate)?.title;
      const head = `${event.data.gate}: ${event.data.answer}`;
      const text = withReason(title === undefined ? head : `${head} (${title})`, event.data.note);
      const via = event.data.via;
      return via === undefined ? text : `${text} · ${answerChannelText(via)}`;
    }
    case 'gates.set':
      return 'preset' in event.data
        ? `Gates set to ${event.data.preset}`
        : `Gate ${event.data.gate} set to ${event.data.mode}`;
    case 'say':
      return event.data.text;
    case 'promise.lock': {
      const head = isSwap(before.promise, promiseTerms(event.data))
        ? 'Promise changed'
        : 'Promise locked';
      return `${head}: ${promiseText(event.data)}`;
    }
    case 'asset.add':
      if (event.data.deliver !== undefined) {
        const { deliverable } = event.data.deliver;
        const platforms = platformNames(event.data.deliver).join(', ');
        const head = `Asset ${event.data.asset} delivered as ${deliverable}`;
        return platforms === '' ? head : `${head} for ${platforms}`;
      }
      return event.data.slot === undefined
        ? `Asset ${event.data.asset} added`
        : `Asset ${event.data.asset} added to ${event.data.slot}`;
    case 'asset.status':
      return `Asset ${event.data.asset} ${event.data.status}`;
    case 'version.add':
      return `${event.data.deliverable} v${event.data.version}: ${event.data.asset}`;
    case 'check': {
      const { name, verdict } = event.data;
      return `Check ${name}: ${verdict}${checkMeasure(event.data)}`;
    }
    case 'note.add':
      return `Note ${event.data.note}: ${event.data.text}`;
    case 'note.answer':
      return event.data.addressed_in === undefined
        ? `Answer to ${event.data.note}: ${event.data.text}`
        : `Answer to ${event.data.note} (addressed in v${event.data.addressed_in}): ${event.data.text}`;
    case 'spend.reserve': {
      const { usd, provider, model } = event.data;
      const target = model === undefined ? provider : `${provider}/${model}`;
      return `Reserved ${usdText(usd)} for ${target}`;
    }
    case 'spend.settle': {
      const { usd, basis, reason } = event.data;
      const how = basis === undefined ? '' : ` (${SETTLE_BASIS_TEXT[basis]})`;
      return `Spent ${usdText(usd)}${how}${reason === undefined ? '' : `: ${reason}`}`;
    }
    case 'spend.release':
      return event.data.reason === undefined
        ? 'Released reservation'
        : `Released reservation: ${event.data.reason}`;
    case 'share.push':
      return `Shared to ${event.data.target}`;
    case 'lesson.add':
      return `Lesson for ${event.data.note} (${event.data.layer === 'home' ? 'studio home' : 'this project'}): ${event.data.text}`;
    case 'lesson.promote':
      return `Lesson ${event.data.lesson} moved to the studio home (${event.data.note})`;
    case 'upload.start':
      return `Upload of ${event.data.asset} to ${event.data.platform} (${event.data.privacy}) started`;
    case 'upload.done':
      return `Uploaded ${event.data.asset} to ${event.data.platform}: ${event.data.url}`;
    case 'work.end': {
      const { work, outcome, reason } = event.data;
      const open = before.work[work];
      if (open === undefined || (outcome !== 'failed' && outcome !== 'lost')) return null;
      return `${workText(open)} ${brokenText({ outcome, reason })}`;
    }
    case 'output.show': {
      const { part, title } = event.data;
      const what = 'text' in event.data ? event.data.text : event.data.asset;
      const head = `Early result${part === undefined ? '' : ` for ${part}`}`;
      return `${head}: ${title === undefined ? what : `${title} (${what})`}`;
    }
    case 'doc.put':
    case 'work.start':
      return null;
  }
}
