import type { Author, EventDataOf, EventType, StudioEvent } from '../../../src/core/pure.js';

/*
 * Test fixture: a made-up run log for the view-model tests. Only tests import this file.
 */

/**
 * The run id of the fixture.
 */
export const RUN = 'r1';

/**
 * Builds event lines for one run with ids `ev_000…<n>` and one minute between events, from
 * 09:00 UTC on a fixed day.
 */
export class LogBuilder {
  /**
   * The events so far.
   */
  readonly events: StudioEvent[] = [];

  /**
   * Makes a builder for one run.
   */
  constructor(private readonly run: string = RUN) {}

  /**
   * Adds one event and returns the builder.
   */
  add<T extends EventType>(type: T, by: Author, data: EventDataOf<T>): this {
    const n = this.events.length + 1;
    const at = new Date(Date.UTC(2026, 0, 5, 9, n)).toISOString();
    const id = `ev_${String(n).padStart(26, '0')}`;
    this.events.push({ v: 1, id, at, run: this.run, by, type, data } as StudioEvent);
    return this;
  }
}

/**
 * A standard run with a $12 budget on the Checkpoints preset, 16 events:
 *
 * 1. run.start · 2. W0 · 3. brief block (no feed line) · 4. W1 (the brief gate passes in auto) ·
 * 5. concept gate opens · 6. the user picks c1 · 7. promise locked · 8. W2 · 9. $1.20 reserved ·
 * 10. $0.60 settled · 11. $1.20 reserved · 12. storyboard gate opens · 13. the user approves ·
 * 14. W3 · 15. the agent says the pilot is ready · 16. the pilot-take gate opens and waits.
 */
export function waitingAtPilotGate(): StudioEvent[] {
  return new LogBuilder()
    .add('run.start', 'user', {
      title: 'Trail shoe teaser',
      size: 'standard',
      budget_usd: 12,
      gates: 'checkpoints',
    })
    .add('stage.enter', 'agent', { stage: 'W0' })
    .add('doc.put', 'agent', { block: 'brief', id: 'brief', body: {} })
    .add('stage.enter', 'agent', { stage: 'W1' })
    .add('gate.open', 'agent', {
      gate: 'concept-and-budget',
      title: 'Pick a concept',
      options: ['c1', 'c2'],
    })
    .add('gate.resolve', 'user', { gate: 'concept-and-budget', answer: 'c1' })
    .add('promise.lock', 'agent', {
      provider: 'gateway',
      model: 'video-b',
      length_s: 30,
      format: '9:16',
      motion: 'slow push-ins',
    })
    .add('stage.enter', 'agent', { stage: 'W2' })
    .add('spend.reserve', 'studio', { call: 'k1', provider: 'gateway', usd: 1.2 })
    .add('spend.settle', 'studio', { call: 'k1', usd: 0.6 })
    .add('spend.reserve', 'studio', { call: 'k2', provider: 'gateway', usd: 1.2 })
    .add('gate.open', 'agent', {
      gate: 'storyboard',
      title: 'Approve the storyboard?',
      options: [],
    })
    .add('gate.resolve', 'user', { gate: 'storyboard', answer: 'approve' })
    .add('stage.enter', 'agent', { stage: 'W3' })
    .add('say', 'agent', { text: 'The shot 2 pilot is ready.' })
    .add('gate.open', 'agent', {
      gate: 'pilot-take',
      title: 'Approve the shot 2 pilot as the house style?',
      options: [],
    }).events;
}
