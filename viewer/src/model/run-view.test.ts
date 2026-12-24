import { describe, expect, it } from 'vitest';
import { emptyRunState, fold } from '../../../src/core/pure.js';
import { LogBuilder, waitingAtPilotGate } from './run-fixture.js';
import {
  dayClockText,
  detailLines,
  finalPassNote,
  gateView,
  positionOfFeedLine,
  replayState,
  runSummaries,
  sinceView,
  spendRing,
  stageMarks,
  stageSummary,
  stateChip,
  stepPosition,
} from './run-view.js';

const events = waitingAtPilotGate();
const at = (n: number): string => events[n - 1]!.at;
const id = (n: number): string => events[n - 1]!.id;

function marks(state = fold(events)) {
  return stageMarks(state).map(({ stage, status, signedAt, signedBy }) => ({
    stage,
    status,
    signedAt,
    signedBy,
  }));
}

describe('stage marks', () => {
  it('signs off each stage whose gate passed, and marks the stage that waits at a gate', () => {
    expect(marks()).toEqual([
      // The brief gate is auto on Checkpoints: it passed when the run entered W1, with no answer.
      { stage: 'W0', status: 'signed', signedAt: null, signedBy: null },
      { stage: 'W1', status: 'signed', signedAt: at(6), signedBy: 'user' },
      { stage: 'W2', status: 'signed', signedAt: at(13), signedBy: 'user' },
      { stage: 'W3', status: 'waiting', signedAt: null, signedBy: null },
      { stage: 'W4', status: 'todo', signedAt: null, signedBy: null },
      { stage: 'W5', status: 'todo', signedAt: null, signedBy: null },
      { stage: 'W6', status: 'todo', signedAt: null, signedBy: null },
      { stage: 'W7', status: 'todo', signedAt: null, signedBy: null },
    ]);
  });

  it('marks the stages a quick job skips, and the current stage with no open gate', () => {
    const quick = new LogBuilder()
      .add('run.start', 'user', {
        title: 'Cut',
        size: 'quick',
        budget_usd: 0,
        gates: 'checkpoints',
      })
      .add('stage.enter', 'agent', { stage: 'W0' })
      .add('stage.enter', 'agent', { stage: 'W3' }).events;
    expect(marks(fold(quick)).map((mark) => mark.status)).toEqual([
      'signed', // brief: auto, and the run went past W0
      'skipped', // concept-and-budget asks on Checkpoints, so skipping W1 does not pass it
      'skipped', // storyboard asks too: with no promise yet, generation counts as paid
      'now',
      'todo',
      'todo',
      'todo',
      'todo',
    ]);
  });
});

describe('stage marks of a run that skips post and review', () => {
  const builder = new LogBuilder();
  builder.events.push(...waitingAtPilotGate());
  builder
    .add('gate.resolve', 'user', { gate: 'pilot-take', answer: 'approve' })
    .add('stage.enter', 'agent', { stage: 'W6' })
    .add('gate.open', 'agent', { gate: 'final', title: 'Ship it?', options: [] });
  const statuses = (log = builder.events) => marks(fold(log)).map((mark) => mark.status);

  it('marks the stages the run never entered as skipped, and waits at the final gate where it was asked', () => {
    expect(statuses()).toEqual([
      'signed',
      'signed',
      'signed',
      'signed',
      'skipped', // W4: the version gate passes in auto, but the run never entered post
      'skipped', // W5: the final gate closes review by the rules, but it was asked in W6
      'waiting',
      'todo',
    ]);
  });

  it('signs off the stage the final gate was asked in when the user approves', () => {
    const answered = new LogBuilder();
    answered.events.push(...builder.events);
    answered.add('gate.resolve', 'user', { gate: 'final', answer: 'approve' });
    expect(statuses(answered.events).slice(4)).toEqual(['skipped', 'skipped', 'signed', 'todo']);
  });

  it('shows the final gate waiting again when a version comes after the user passed it', () => {
    const changed = new LogBuilder();
    changed.events.push(...builder.events);
    changed
      .add('gate.resolve', 'user', { gate: 'final', answer: 'approve' })
      .add('asset.add', 'studio', { asset: 'as_v2' })
      .add('version.add', 'agent', { deliverable: 'teaser', version: 2, asset: 'as_v2' });
    expect(statuses(changed.events).slice(4)).toEqual(['skipped', 'skipped', 'waiting', 'todo']);
  });

  it('says what the final pass no longer covers, as the CLI refuses it', () => {
    const passed = new LogBuilder();
    passed.events.push(...builder.events);
    passed.add('gate.resolve', 'user', { gate: 'final', answer: 'approve' });
    const changed = new LogBuilder();
    changed.events.push(...passed.events);
    changed
      .add('asset.add', 'studio', { asset: 'as_v2' })
      .add('version.add', 'agent', { deliverable: 'teaser', version: 2, asset: 'as_v2' });
    const added = new LogBuilder();
    added.events.push(...passed.events);
    added.add('asset.add', 'studio', { asset: 'as_text' });

    expect(finalPassNote(fold(passed.events))).toBeNull();
    expect(finalPassNote(fold(changed.events))).toBe(
      'The run changed after your pass: teaser v2 (as_v2) was added. Nothing ships until you pass the final gate again.',
    );
    // A file added after the pass: the stage stays signed, and the note names what is not covered.
    expect(statuses(added.events).slice(4)).toEqual(['skipped', 'skipped', 'signed', 'todo']);
    expect(finalPassNote(fold(added.events))).toBe(
      'Added after your pass: as_text. No delivery can use it until you pass the final gate again.',
    );
  });
});

describe('stage summary of an ended run', () => {
  /*
   * A run that never opens a pilot-take gate in production, answers the final gate in review,
   * ends in delivery and never enters the wrap.
   */
  const endedLog = (via?: 'page' | 'cli') =>
    new LogBuilder()
      .add('run.start', 'user', {
        title: 'Cut',
        size: 'standard',
        budget_usd: 5,
        gates: 'checkpoints',
      })
      .add('stage.enter', 'agent', { stage: 'W3' })
      .add('stage.enter', 'agent', { stage: 'W5' })
      .add('gate.open', 'agent', { gate: 'final', title: 'Ship it?', options: [] })
      .add('gate.resolve', 'user', {
        gate: 'final',
        answer: 'approve',
        ...(via === undefined ? {} : { via }),
      })
      .add('stage.enter', 'agent', { stage: 'W6' })
      .add('run.end', 'agent', {}).events;
  const ended = endedLog();
  const summary = (stage: string) =>
    stageSummary(stageMarks(fold(ended)).find((mark) => mark.stage === stage)!);

  it('says the stage the run ended in is done, in the stage list and the details alike', () => {
    expect(summary('W6')).toEqual({ status: 'done', state: 'done', gates: 'none' });
  });

  it('shows the wrap as done once the run ended, though no W7 stage entry was written', () => {
    expect(summary('W7')).toEqual({ status: 'done', state: 'done', gates: 'none' });
  });

  it('names only the gates that were opened in a stage', () => {
    expect(summary('W5').gates).toBe('final');
    // Production closes with pilot-take by the rules, but no pilot-take gate was ever opened.
    expect(stageMarks(fold(ended)).find((mark) => mark.stage === 'W3')?.gate).toBe('pilot-take');
    expect(summary('W3').gates).toBe('none');
  });

  it('says where the signing answer was given, when the log records it', () => {
    const w5 = (log: typeof ended) =>
      stageSummary(stageMarks(fold(log)).find((mark) => mark.stage === 'W5')!).state;
    expect(w5(endedLog('cli'))).toMatch(/^signed off \d\d:\d\d by you, answered from the CLI$/);
    expect(w5(endedLog('page'))).toMatch(/^signed off \d\d:\d\d by you, answered on the page$/);
    expect(w5(ended)).toMatch(/^signed off \d\d:\d\d by you$/);
  });
});

describe('gate detail', () => {
  it('splits the detail into one line per item at each semicolon and line break', () => {
    expect(detailLines('clip-1 v1 (24.2 s); clip-2 v2 (23.9 s);\nNo review ran.\n\n')).toEqual([
      'clip-1 v1 (24.2 s)',
      'clip-2 v2 (23.9 s)',
      'No review ran.',
    ]);
    expect(detailLines(null)).toEqual([]);
  });
});

describe('spend ring', () => {
  it('shows settled and reserved spend against the budget', () => {
    expect(spendRing(fold(events))).toMatchObject({
      settledUsd: 0.6,
      reservedUsd: 1.2,
      settledPct: 5,
      committedPct: 15,
      over: false,
      amount: '$0.60',
      held: '+$1.20',
      ofBudget: '/ $12.00',
      label: '$0.60 settled, $1.20 reserved of a $12.00 budget',
    });
  });

  it('shows no reserved amount when no call is open', () => {
    expect(spendRing(emptyRunState()).held).toBeNull();
  });

  it('says so when the run has no budget', () => {
    expect(spendRing(emptyRunState())).toMatchObject({
      budgetUsd: null,
      settledPct: 0,
      committedPct: 0,
      ofBudget: 'no budget',
      label: '$0.00 settled, $0.00 reserved, no budget',
    });
  });

  it('fills the ring and flags over budget when a $0 run commits money', () => {
    const free = new LogBuilder()
      .add('run.start', 'user', { title: 'Free', size: 'quick', budget_usd: 0, gates: 'steer' })
      .add('spend.reserve', 'studio', { call: 'k1', provider: 'gateway', usd: 0.5 }).events;
    expect(spendRing(fold(free))).toMatchObject({ committedPct: 100, over: true });
  });
});

describe('gate answers', () => {
  it('offers one button per allowed answer, the first one primary, notes with a text field', () => {
    expect(gateView(fold(events))).toEqual({
      gate: 'pilot-take',
      title: 'Approve the shot 2 pilot as the house style?',
      lines: [],
      at: at(16),
      more: 0,
      advice: null,
      answers: [
        { answer: 'approve', label: 'Approve', primary: true, needsNote: false },
        { answer: 'notes', label: 'Notes', primary: false, needsNote: true },
        { answer: 'reject', label: 'Reject', primary: false, needsNote: false },
      ],
    });
  });

  it('offers the options of a choice gate before notes and reject', () => {
    const atConcept = replayState(events, 5);
    expect(gateView(atConcept)?.answers.map((answer) => answer.answer)).toEqual([
      'c1',
      'c2',
      'notes',
      'reject',
    ]);
  });

  /*
   * A final gate where the only blocker is a check that did not run: approve alone passes the
   * gate but delivery stays blocked, so the page suggests "Accept missing checks" and says why.
   */
  function finalGate(verdicts: ('not_run' | 'fail')[]) {
    const log = new LogBuilder().add('run.start', 'user', {
      title: 'Clips',
      size: 'quick',
      budget_usd: 0,
      gates: 'steer',
    });
    verdicts.forEach((verdict, index) =>
      log.add('check', 'agent', {
        id: `ck_${index}`,
        kind: 'reviewed',
        name: `c${index}`,
        verdict,
      }),
    );
    log.add('gate.open', 'agent', {
      gate: 'final',
      title: 'Ship?',
      options: ['approve', 'accept-not-run'],
    });
    return gateView(fold(log.events));
  }

  it('suggests accepting missing checks when approve alone leaves delivery blocked', () => {
    const view = finalGate(['not_run', 'not_run']);
    expect(view?.answers.map(({ answer, primary }) => [answer, primary])).toEqual([
      ['accept-not-run', true],
      ['approve', false],
      ['notes', false],
      ['reject', false],
    ]);
    expect(view?.advice).toBe(
      '2 checks did not run: approve alone keeps delivery blocked; “Accept missing checks” lets it ship.',
    );
  });

  it('keeps the gate order when a check failed, since no answer ships then', () => {
    const view = finalGate(['not_run', 'fail']);
    expect(view?.answers[0]).toMatchObject({ answer: 'approve', primary: true });
    expect(view?.advice).toBeNull();
  });

  it('shows no gate when none is open', () => {
    expect(gateView(replayState(events, 4))).toBeNull();
  });
});

describe('events since the user last looked', () => {
  it('counts the run events after the last one seen, with who wrote the newest', () => {
    expect(sinceView(events, id(13))).toEqual({ count: 3, lastBy: 'agent', lastAt: at(16) });
  });

  it('counts nothing before the first record', () => {
    expect(sinceView(events, null).count).toBe(0);
  });

  it('counts nothing when the newest event was seen', () => {
    expect(sinceView(events, id(16)).count).toBe(0);
  });
});

describe('scrubber replay', () => {
  it('shows the run as it was at a past event', () => {
    const atStoryboard = replayState(events, 12);
    expect(gateView(atStoryboard)?.gate).toBe('storyboard');
    expect(stateChip(atStoryboard)).toEqual({ label: 'waiting on you', tone: 'decide' });
    expect(marks(atStoryboard)[2]?.status).toBe('waiting');
    expect(spendRing(atStoryboard).committedPct).toBe(15);
    expect(spendRing(replayState(events, 9)).committedPct).toBe(10);

    const afterApproval = replayState(events, 13);
    expect(marks(afterApproval)[2]?.status).toBe('signed');
    expect(stateChip(afterApproval)).toEqual({ label: 'running', tone: 'info' });
  });

  it('shows the live run at the null position', () => {
    expect(replayState(events, null)).toEqual(fold(events));
  });

  it('steps one event at a time, stops at the first event, and turns live at the last', () => {
    expect(stepPosition(16, null, -1)).toBe(15);
    expect(stepPosition(16, 15, 1)).toBeNull();
    expect(stepPosition(16, 1, -1)).toBe(1);
    expect(stepPosition(16, null, 1)).toBeNull();
    expect(stepPosition(0, null, -1)).toBeNull();
  });

  it('finds the event that writes a feed line; a block event writes none', () => {
    // Feed lines: 1 run.start, 2 W0, (3 doc.put has none), 4 W1.
    expect(positionOfFeedLine(events, 0)).toBe(1);
    expect(positionOfFeedLine(events, 2)).toBe(4);
    expect(positionOfFeedLine(events, 99)).toBeNull();
  });
});

describe('run list and state chip', () => {
  it('lists each run with its title and state', () => {
    const second = new LogBuilder('r2').add('run.start', 'user', {
      title: 'Variants',
      size: 'quick',
      budget_usd: 0,
      gates: 'autopilot',
    }).events;
    expect(runSummaries([...events, ...second])).toEqual([
      { id: 'r1', title: 'Trail shoe teaser', chip: { label: 'waiting on you', tone: 'decide' } },
      { id: 'r2', title: 'Variants', chip: { label: 'running', tone: 'info' } },
    ]);
  });

  it('says who paused a run', () => {
    const paused = [...events];
    const log = new LogBuilder();
    log.events.push(...paused);
    log.add('run.pause', 'user', {});
    expect(stateChip(fold(log.events))).toEqual({ label: 'paused by you', tone: 'warn' });
  });
});

describe('a time with its day', () => {
  // Local times, so the test holds in every time zone.
  const at = new Date(2026, 0, 5, 9, 2);
  const text = (now: Date) => dayClockText(at.toISOString(), now.getTime());

  it('is the clock alone today, with the day before on another day', () => {
    expect(text(new Date(2026, 0, 5, 23, 0))).toBe('09:02');
    expect(text(new Date(2026, 0, 6, 8, 0))).toMatch(/5.* 09:02$/);
    expect(text(new Date(2026, 0, 6, 8, 0))).not.toContain('2026');
    expect(text(new Date(2027, 0, 5, 9, 2))).toMatch(/2026.* 09:02$/);
  });
});
