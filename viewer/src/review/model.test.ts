import { describe, expect, it } from 'vitest';
import { fold } from '../../../src/core/pure.js';
import { LogBuilder } from '../model/run-fixture.js';
import {
  deliverableNotes,
  dragRegion,
  noteTime,
  reviewDeliverables,
  reviewFocus,
  roundNoteCount,
} from './model.js';

/*
 * A run with clip-1 v1 and v2 and clip-2 v1: the user pins two notes on clip-1 v1 and sends
 * them, the agent answers one with v2, and the user pins one more note on v2 in round 2.
 */
function reviewRun() {
  return fold(
    new LogBuilder()
      .add('run.start', 'user', {
        title: 'Talk clips',
        size: 'quick',
        budget_usd: 0,
        gates: 'checkpoints',
      })
      .add('version.add', 'agent', { deliverable: 'clip-1', version: 1, asset: 'as_a1' })
      .add('version.add', 'agent', { deliverable: 'clip-2', version: 1, asset: 'as_b1' })
      .add('gate.open', 'agent', { gate: 'final', title: 'Ship?', options: ['approve', 'notes'] })
      .add('note.add', 'user', { note: 'nt_late', asset: 'as_a1', at_s: 4.5, text: 'Late' })
      .add('note.add', 'user', {
        note: 'nt_early',
        asset: 'as_a1',
        at_s: 0,
        end_s: 0.6,
        text: 'Starts early',
      })
      .add('gate.resolve', 'user', { gate: 'final', answer: 'notes' })
      .add('version.add', 'agent', { deliverable: 'clip-1', version: 2, asset: 'as_a2' })
      .add('note.answer', 'agent', { note: 'nt_early', text: 'Trimmed', addressed_in: 2 })
      .add('note.answer', 'agent', { note: 'nt_late', text: 'Kept on purpose' })
      .add('note.add', 'user', { note: 'nt_v2', asset: 'as_a2', at_s: 61.25, text: 'Hum' }).events,
  );
}

describe('review room model', () => {
  it('shows the deliverable with the newest version and its latest version by default', () => {
    const state = reviewRun();
    const focus = reviewFocus(reviewDeliverables(state), { deliverable: null, version: null });
    expect([focus?.deliverable.name, focus?.version.version, focus?.before?.version]).toEqual([
      'clip-1',
      2,
      1,
    ]);
  });

  it('shows a picked version with no version before it, and falls back from a missing pick', () => {
    const deliverables = reviewDeliverables(reviewRun());
    const first = reviewFocus(deliverables, { deliverable: 'clip-1', version: 1 });
    const gone = reviewFocus(deliverables, { deliverable: 'clip-9', version: 4 });
    expect([first?.version.asset, first?.before]).toEqual(['as_a1', null]);
    expect(gone?.version.asset).toBe('as_a2');
  });

  it('has nothing to review before the first version', () => {
    const state = fold(
      new LogBuilder().add('run.start', 'user', {
        title: 'Talk clips',
        size: 'quick',
        budget_usd: 0,
        gates: 'checkpoints',
      }).events,
    );
    expect(reviewFocus(reviewDeliverables(state), { deliverable: null, version: null })).toBe(null);
  });

  it('numbers the notes per version in time order, newest version first, with their status', () => {
    const notes = deliverableNotes(reviewRun(), 'clip-1');
    expect(notes.map((entry) => [entry.note.note, entry.version, entry.n, entry.status])).toEqual([
      ['nt_v2', 2, 1, 'open'],
      ['nt_early', 1, 1, 'addressed'],
      ['nt_late', 1, 2, 'answered'],
    ]);
    expect(deliverableNotes(reviewRun(), 'clip-2')).toEqual([]);
  });

  it('counts only the notes of the current round for the notes answer', () => {
    expect(roundNoteCount(reviewRun())).toBe(1);
  });

  it('writes a note time as m:ss.s, a range with both ends, or no time', () => {
    const state = reviewRun();
    expect(
      ['nt_v2', 'nt_early']
        .map((id) => noteTime(state.notes[id]!))
        .concat(noteTime({ ...state.notes['nt_v2']!, atS: undefined })),
    ).toEqual(['1:01.3', '0:00.0–0:00.6', 'no time']);
  });

  it('turns a drag into a region inside the frame, and a tap into no region', () => {
    expect(dragRegion({ x: 0.9, y: 0.8 }, { x: 0.1, y: 1.2 })).toEqual({
      x: 0.1,
      y: 0.8,
      w: 0.8,
      h: 0.2,
    });
    expect(dragRegion({ x: 0.5, y: 0.5 }, { x: 0.51, y: 0.52 })).toBe(null);
  });
});
