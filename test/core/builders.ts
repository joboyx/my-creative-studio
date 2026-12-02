import {
  type AssetInput,
  type Author,
  type EventDataOf,
  type EventOf,
  type EventType,
  type GatePreset,
  type KnownEvent,
  type UnknownEvent,
  newEventId,
} from '../../src/core/index.js';
import { makeTempDir, removeTempDir } from '../temp-dir.js';

const START = Date.parse('2026-12-02T14:00:00.000Z');
let tick = 0;

/**
 * Options for a built event: who wrote it, which run, and when.
 */
export interface EventOptions {
  /**
   * The author; defaults to `agent`.
   */
  by?: Author;
  /**
   * The run id; defaults to `r1`.
   */
  run?: string;
  /**
   * The time; defaults to one second after the previous built event.
   */
  at?: string;
}

function nextAt(): string {
  tick += 1;
  return new Date(START + tick * 1000).toISOString();
}

/**
 * Builds a valid known event, as a reader would return it.
 */
export function ev<T extends EventType>(
  type: T,
  data: EventDataOf<T>,
  options: EventOptions = {},
): EventOf<T> {
  return {
    v: 1,
    id: newEventId(),
    at: options.at ?? nextAt(),
    run: options.run ?? 'r1',
    by: options.by ?? 'agent',
    type,
    data,
  } as EventOf<T>;
}

/**
 * Builds an event with a valid envelope and a type this version does not know.
 */
export function unknownEv(type: string, data: unknown = {}): UnknownEvent {
  return { v: 1, id: newEventId(), at: nextAt(), run: 'r1', by: 'studio', type, data };
}

/**
 * Builds a valid asset record input for `appendAsset`.
 */
export function assetInput(overrides: Partial<AssetInput> = {}): AssetInput {
  return {
    path: 'assets/shot2/take-pilot.mp4',
    type: 'video',
    hash: `sha256:${'ab'.repeat(32)}`,
    parents: [],
    made: { tool: 'video.generate', provider: 'example', seed: 4411, deterministic: false },
    cost_usd: 0.6,
    rights: { source: null, licence: 'generated', ai_made: true, people: [] },
    ...overrides,
  };
}

/**
 * Makes an empty temp folder for one test and returns its path and a cleanup function.
 */
export function tempProject(): { dir: string; cleanup: () => void } {
  const dir = makeTempDir('mycs-core-');
  return { dir, cleanup: () => removeTempDir(dir) };
}

/**
 * A promise as the agent locks it at W1.
 */
export const PROMISE: EventDataOf<'promise.lock'> = {
  provider: 'example',
  model: 'video-1',
  length_s: 30,
  format: '9:16',
  motion: 'live action',
};

/**
 * A run that may spend: started by the user with a budget and a preset, the concept and budget
 * approved by the user, and the promise locked. Defaults: $20 budget, Checkpoints.
 */
export function approvedRun(
  options: { budgetUsd?: number; gates?: GatePreset } = {},
): KnownEvent[] {
  return [
    ev(
      'run.start',
      {
        title: 'Launch cut',
        size: 'standard',
        budget_usd: options.budgetUsd ?? 20,
        gates: options.gates ?? 'checkpoints',
      },
      { by: 'user' },
    ),
    ev('stage.enter', { stage: 'W1' }),
    ev('gate.resolve', { gate: 'concept-and-budget', answer: 'approve' }, { by: 'user' }),
    ev('promise.lock', PROMISE),
  ];
}

/**
 * The sample run of the design, up to the pilot take of production: brief approved, concept
 * picked with the promise locked, storyboard approved after $1.20 of style frames, a $3.60 pilot
 * take for shot 2 settled, the pilot-take gate open, and $1.20 reserved for the next shot.
 */
export function sampleRun(): KnownEvent[] {
  return [
    // The studio starts the run on the preset and budget of the user's home settings.
    ev(
      'run.start',
      {
        title: 'Launch cut',
        size: 'standard',
        budget_usd: 20,
        gates: 'checkpoints',
        workflow: 'clips',
      },
      { by: 'studio' },
    ),
    ev('stage.enter', { stage: 'W0' }),
    ev('doc.put', { block: 'brief', id: 'brief', title: 'Brief', body: { goal: 'Launch' } }),
    ev('gate.open', { gate: 'brief', title: 'Approve the brief?', options: ['approve', 'notes'] }),
    ev('gate.resolve', { gate: 'brief', answer: 'approve' }, { by: 'user' }),
    ev('stage.enter', { stage: 'W1' }),
    ev('doc.put', { block: 'concepts', id: 'concepts', body: [{ name: 'Night drive' }] }),
    ev('gate.open', {
      gate: 'concept-and-budget',
      title: 'Pick a concept and approve the budget',
      options: ['night-drive', 'notes'],
    }),
    ev('gate.resolve', { gate: 'concept-and-budget', answer: 'night-drive' }, { by: 'user' }),
    ev('promise.lock', PROMISE),
    ev('say', { text: 'Promise locked: 9:16, 30 s', why: 'The concept gate passed' }),
    ev('stage.enter', { stage: 'W2' }),
    ev('spend.reserve', { call: 'c1', provider: 'example', model: 'frames-1', usd: 1.2 }),
    ev('spend.settle', { call: 'c1', usd: 1.2 }, { by: 'studio' }),
    ev('doc.put', { block: 'storyboard', id: 'storyboard', body: { shots: 3 } }),
    ev('gate.open', { gate: 'storyboard', title: 'Approve the storyboard', options: ['approve'] }),
    ev('gate.resolve', { gate: 'storyboard', answer: 'approve' }, { by: 'user' }),
    ev('stage.enter', { stage: 'W3' }),
    ev('spend.reserve', { call: 'c2', provider: 'example', usd: 3.6 }),
    ev('spend.settle', { call: 'c2', usd: 3.6 }, { by: 'studio' }),
    ev('asset.add', { asset: 'as_pilot', slot: 'shot2' }, { by: 'studio' }),
    ev(
      'check',
      {
        id: 'ck_19',
        asset: 'as_pilot',
        kind: 'measured',
        name: 'duration',
        metric: 'seconds',
        value: 5,
        threshold: 5,
        verdict: 'pass',
      },
      { by: 'studio' },
    ),
    ev('gate.open', {
      gate: 'pilot-take',
      title: 'Pilot take for shot 2 is ready',
      asset: 'as_pilot',
      options: ['approve', 'notes'],
    }),
    ev('spend.reserve', { call: 'c3', provider: 'example', usd: 1.2 }),
  ];
}
