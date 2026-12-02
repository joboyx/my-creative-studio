import { sumSpend, usdText } from './money.js';
import { AUTO } from './rules/gates.js';
import {
  type DocState,
  type FeedItem,
  type NoteState,
  type OpenGate,
  type PromiseLock,
  type ResolvedGate,
  type RunState,
  type SpendCall,
  emptyRunState,
} from './run-state.js';
import {
  type AssetStatus,
  type EventDataOf,
  type KnownEvent,
  type Stage,
  type StudioEvent,
  isKnownEvent,
} from './schema/event.js';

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
  const base: RunState = {
    ...state,
    run: state.run ?? event.run,
    lastIndex: state.lastIndex + 1,
    lastEventId: event.id,
  };
  if (!isKnownEvent(event)) return { ...base, unknownEvents: state.unknownEvents + 1 };
  const next = applyKnown(base, event);
  const text = feedText(event, state);
  if (text === null) return next;
  const item: FeedItem = { at: event.at, by: event.by, kind: event.type, text };
  if (event.type === 'say' && event.data.why !== undefined) item.why = event.data.why;
  return { ...next, feed: [...next.feed, item] };
}

/**
 * Folds events into a run state. With `runId`, only the events of that run count.
 */
export function fold(events: readonly StudioEvent[], runId?: string): RunState {
  const selected = runId === undefined ? events : events.filter((event) => event.run === runId);
  return selected.reduce(apply, emptyRunState());
}

/**
 * The run state after the first `n` events of the log: the scrubber shows the run at a past event.
 */
export function stateAt(events: readonly StudioEvent[], n: number, runId?: string): RunState {
  return fold(events.slice(0, n), runId);
}

function applyKnown(state: RunState, event: KnownEvent): RunState {
  switch (event.type) {
    case 'run.start':
      return {
        ...state,
        title: event.data.title,
        size: event.data.size,
        budgetUsd: event.data.budget_usd,
        workflow: event.data.workflow ?? null,
        gates: { preset: event.data.gates, modes: {} },
      };
    case 'stage.enter':
      return { ...state, stage: event.data.stage, stages: [...state.stages, event.data.stage] };
    case 'run.pause':
      return { ...state, paused: true };
    case 'run.resume':
      return { ...state, paused: false };
    case 'run.stop':
      return { ...state, stopped: true };
    case 'run.end':
      return { ...state, ended: true };
    case 'gate.open': {
      const { gate, title, detail, asset, options } = event.data;
      const open: OpenGate = { gate, title, options, at: event.at };
      if (detail !== undefined) open.detail = detail;
      if (asset !== undefined) open.asset = asset;
      // Opening a gate that is already open replaces it: one gate name waits for one answer.
      return { ...state, openGates: [...state.openGates.filter((g) => g.gate !== gate), open] };
    }
    case 'gate.resolve': {
      const { gate, answer, note } = event.data;
      const open = state.openGates.find((g) => g.gate === gate);
      const resolved: ResolvedGate = {
        gate,
        title: open?.title ?? null,
        answer,
        by: event.by,
        at: event.at,
        index: state.lastIndex,
      };
      if (note !== undefined) resolved.note = note;
      return {
        ...state,
        openGates: state.openGates.filter((g) => g.gate !== gate),
        resolvedGates: [...state.resolvedGates, resolved],
      };
    }
    case 'gates.set':
      return { ...state, gates: setGates(state.gates, event.data) };
    case 'doc.put': {
      const { block, id, title, body } = event.data;
      const doc: DocState = { block, id, body, by: event.by, at: event.at };
      if (title !== undefined) doc.title = title;
      return { ...state, docs: { ...state.docs, [id]: doc } };
    }
    case 'say':
    case 'warn':
    case 'share.push':
      return state;
    case 'promise.lock': {
      const terms = promiseTerms(event.data);
      const lock: PromiseLock = { ...terms, at: event.at, index: state.lastIndex };
      // The projection only records a swap; the rules decide what a swap stops or re-opens.
      if (!isSwap(state.promise, terms)) return { ...state, promise: lock };
      return {
        ...state,
        promise: lock,
        promiseSwaps: state.promiseSwaps + 1,
        lastSwapIndex: state.lastIndex,
      };
    }
    case 'asset.add': {
      const { asset, slot } = event.data;
      const next = withAssets(state, { ...state.assets, [asset]: 'draft' });
      if (slot === undefined) return next;
      return { ...next, slots: { ...state.slots, [slot]: [...(state.slots[slot] ?? []), asset] } };
    }
    case 'asset.status':
      return withAssets(state, { ...state.assets, [event.data.asset]: event.data.status });
    case 'version.add': {
      const { deliverable, version, asset } = event.data;
      const list = state.versions[deliverable] ?? [];
      return {
        ...state,
        versions: { ...state.versions, [deliverable]: [...list, { version, asset, at: event.at }] },
      };
    }
    case 'check': {
      const result = { ...event.data, at: event.at, index: state.lastIndex };
      const checks = { ...state.checks, [event.data.id]: result };
      const checkCounts = { pass: 0, fail: 0, not_run: 0 };
      for (const check of Object.values(checks)) checkCounts[check.verdict] += 1;
      return { ...state, checks, checkCounts };
    }
    case 'spend.reserve': {
      const { call, provider, model, usd } = event.data;
      const entry: SpendCall = { provider, reservedUsd: usd, settledUsd: null, state: 'reserved' };
      if (model !== undefined) entry.model = model;
      return withSpend(state, { ...state.spend.byCall, [call]: entry });
    }
    case 'spend.settle': {
      const { call, usd } = event.data;
      const before = state.spend.byCall[call] ?? { provider: null, reservedUsd: 0 };
      const entry: SpendCall = { ...before, settledUsd: usd, state: 'settled' };
      return withSpend(state, { ...state.spend.byCall, [call]: entry });
    }
    case 'spend.release': {
      const before = state.spend.byCall[event.data.call];
      // The log does not check references, so a release can name a call with no reservation.
      if (before === undefined) return state;
      const entry: SpendCall = { ...before, state: 'released' };
      return withSpend(state, { ...state.spend.byCall, [event.data.call]: entry });
    }
    case 'note.add': {
      const { note, asset, at_s, region, text } = event.data;
      const entry: NoteState = { note, text, by: event.by, at: event.at, answers: [] };
      if (asset !== undefined) entry.asset = asset;
      if (at_s !== undefined) entry.atS = at_s;
      if (region !== undefined) entry.region = region;
      return { ...state, notes: { ...state.notes, [note]: entry } };
    }
    case 'note.answer': {
      const before = state.notes[event.data.note];
      // The log does not check references: an answer to a missing note shows only in the feed.
      if (before === undefined) return state;
      const answer = { text: event.data.text, by: event.by, at: event.at };
      const entry: NoteState = { ...before, answers: [...before.answers, answer] };
      return { ...state, notes: { ...state.notes, [event.data.note]: entry } };
    }
  }
}

function setGates(gates: RunState['gates'], data: EventDataOf<'gates.set'>): RunState['gates'] {
  // A preset sets every gate, so it replaces the gates the user set one by one.
  if ('preset' in data) return { preset: data.preset, modes: {} };
  return { preset: gates.preset, modes: { ...gates.modes, [data.gate]: data.mode } };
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

function withAssets(state: RunState, assets: Record<string, AssetStatus>): RunState {
  const ids = Object.keys(assets);
  return {
    ...state,
    assets,
    picked: ids.filter((id) => assets[id] === 'picked'),
    rejected: ids.filter((id) => assets[id] === 'rejected'),
  };
}

function withSpend(state: RunState, byCall: Record<string, SpendCall>): RunState {
  return { ...state, spend: { ...sumSpend(Object.values(byCall)), byCall } };
}

function withReason(text: string, reason: string | undefined): string {
  return reason === undefined ? text : `${text}: ${reason}`;
}

/*
 * The feed shows what a person follows: what the agent says, gates, user actions, stage changes,
 * warnings, spend, shares, and asset and check summaries. Composed blocks have their own views.
 */
function feedText(event: KnownEvent, before: RunState): string | null {
  switch (event.type) {
    case 'run.start': {
      const { title, size, budget_usd, gates } = event.data;
      return `Run started: ${title} (${size}, budget ${usdText(budget_usd)}, gates ${gates})`;
    }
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
    case 'warn':
      return `Warning from ${event.data.source}: ${event.data.message}`;
    case 'gate.open':
      return `Waiting at ${event.data.gate}: ${event.data.title}`;
    case 'gate.resolve': {
      if (event.data.answer === AUTO) return `Auto-approved ${event.data.gate}`;
      const title = before.openGates.find((g) => g.gate === event.data.gate)?.title;
      const head = `${event.data.gate}: ${event.data.answer}`;
      const text = title === undefined ? head : `${head} (${title})`;
      return withReason(text, event.data.note);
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
      return event.data.slot === undefined
        ? `Asset ${event.data.asset} added`
        : `Asset ${event.data.asset} added to ${event.data.slot}`;
    case 'asset.status':
      return `Asset ${event.data.asset} ${event.data.status}`;
    case 'version.add':
      return `${event.data.deliverable} v${event.data.version}: ${event.data.asset}`;
    case 'check': {
      const { name, verdict, metric, value, threshold } = event.data;
      const measure =
        metric === undefined || value === undefined
          ? ''
          : ` (${metric} ${value}${threshold === undefined ? '' : `, threshold ${threshold}`})`;
      return `Check ${name}: ${verdict}${measure}`;
    }
    case 'note.add':
      return `Note ${event.data.note}: ${event.data.text}`;
    case 'note.answer':
      return `Answer to ${event.data.note}: ${event.data.text}`;
    case 'spend.reserve': {
      const { usd, provider, model } = event.data;
      const target = model === undefined ? provider : `${provider}/${model}`;
      return `Reserved ${usdText(usd)} for ${target}`;
    }
    case 'spend.settle':
      return `Spent ${usdText(event.data.usd)}`;
    case 'spend.release':
      return 'Released reservation';
    case 'share.push':
      return `Shared to ${event.data.target}`;
    case 'doc.put':
      return null;
  }
}
