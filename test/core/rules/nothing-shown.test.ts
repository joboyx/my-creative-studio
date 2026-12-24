import { describe, expect, it } from 'vitest';
import { type KnownEvent, type Stage, fold } from '../../../src/core/index.js';
import { checkNothingShown } from '../../../src/core/rules/index.js';
import { ev } from '../builders.js';

const START = ev('run.start', { title: 'T', size: 'quick', budget_usd: 0, gates: 'checkpoints' });
const enter = (stage: Stage, more = {}) => ev('stage.enter', { stage, ...more });

// The answer to the agent when it enters W3 from W2, after `events` in W2.
function leaveW2(...events: KnownEvent[]) {
  return checkNothingShown(fold([START, enter('W2'), ...events]), enter('W3'));
}

const REFUSED = { ok: false, code: 'nothing_shown' };

describe('something to see before the next step', () => {
  it.each<[string, KnownEvent]>([
    ['a document', ev('doc.put', { block: 'card', id: 'log', body: 'Notes' })],
    ['a take', ev('asset.add', { asset: 'as_1', slot: 'shot-1' })],
    ['a version', ev('version.add', { deliverable: 'film', version: 1, asset: 'as_1' })],
    [
      'a delivered file',
      ev('asset.add', { asset: 'as_1', deliver: { platform: 'reels', deliverable: 'film' } }),
    ],
    ['a shown file', ev('output.show', { asset: 'as_1' })],
    ['a shown text', ev('output.show', { text: 'Three ideas' })],
  ])('lets the run go on after %s', (_name, event) => {
    expect(leaveW2(event)).toEqual({ ok: true });
  });

  it.each<[string, KnownEvent[]]>([
    ['nothing', []],
    [
      'a tool run and its unpicked file',
      [
        ev('work.start', { work: 'w1', title: 'Finding the shots' }, { by: 'studio' }),
        ev('asset.add', { asset: 'as_1' }, { by: 'studio' }),
        ev('work.end', { work: 'w1', outcome: 'done' }, { by: 'studio' }),
      ],
    ],
    ['a line in the feed', [ev('say', { text: 'Working' })]],
  ])('refuses the next stage after %s', (_name, events) => {
    expect(leaveW2(...events)).toMatchObject(REFUSED);
  });

  it('says what to run, how to give a reason, and which step it is about', () => {
    const state = fold([START, enter('W2', { name: 'Choose the moments', expect: 'the moments' })]);
    const decision = checkNothingShown(state, enter('W4'));

    expect(decision).toMatchObject(REFUSED);
    const message = decision.ok ? '' : decision.message;
    expect(message).toContain('W2 ("Choose the moments")');
    expect(message).toContain('mycs show <asset_id>');
    expect(message).toContain('mycs show --text');
    expect(message).toContain('mycs stage W4 --nothing-to-show "<why>"');
  });

  it('counts only what came since the run entered the stage', () => {
    const shown = ev('output.show', { text: 'The brief in short' });
    const inW1 = [START, enter('W1'), shown];

    expect(checkNothingShown(fold(inW1), enter('W2'))).toEqual({ ok: true });
    expect(checkNothingShown(fold([...inW1, enter('W2')]), enter('W3'))).toMatchObject(REFUSED);
    // The same stage again takes nothing back.
    expect(checkNothingShown(fold([...inW1, enter('W1')]), enter('W2'))).toEqual({ ok: true });
  });

  it('goes on with a reason', () => {
    const state = fold([START, enter('W2')]);
    const reason = enter('W3', { nothing_to_show: 'Only file names changed' });
    expect(checkNothingShown(state, reason)).toEqual({ ok: true });
  });

  it('never holds the first stage, the same one, an earlier one, the end or the user', () => {
    const state = fold([START, enter('W2')]);

    expect(checkNothingShown(fold([START]), enter('W3'))).toEqual({ ok: true });
    expect(checkNothingShown(state, enter('W2'))).toEqual({ ok: true });
    expect(checkNothingShown(state, enter('W1'))).toEqual({ ok: true });
    expect(checkNothingShown(state, ev('run.end', {}))).toEqual({ ok: true });
    expect(checkNothingShown(state, ev('stage.enter', { stage: 'W3' }, { by: 'user' }))).toEqual({
      ok: true,
    });
  });
});

describe('the reason for a step with nothing to show', () => {
  it('is a line of the feed that names the step it is about', () => {
    const { feed } = fold([
      START,
      enter('W2', { name: 'Choose the moments', expect: 'the moments' }),
      enter('W3', { nothing_to_show: 'The user chose them' }),
      enter('W4', { nothing_to_show: 'Only names changed' }),
    ]);
    expect(feed.slice(-2).map((item) => item.why)).toEqual([
      'Nothing to show from “Choose the moments”: The user chose them',
      'Nothing to show from the last step: Only names changed',
    ]);
  });
});
