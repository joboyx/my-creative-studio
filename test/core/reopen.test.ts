import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type GatePreset,
  type KnownEvent,
  type WriterContext,
  addNote,
  appendEvent,
  fold,
  isGatePassed,
  loadSettings,
  readEvents,
  writeEvent,
} from '../../src/core/index.js';
import { reopenForNote } from '../../src/core/actions/note.js';
import { wrapReport } from '../../src/core/wrap.js';
import { makeTempDir, removeTempDir } from '../temp-dir.js';
import { ev } from './builders.js';

/*
 * A review note of the user opens an ended run again. What the run held stays, and no approval or
 * budget rule gets weaker by it.
 */

const user = { by: 'user' } as const;
const start = (budget_usd = 0, gates: GatePreset = 'checkpoints') =>
  ev('run.start', { title: 'Sound logo', size: 'quick', budget_usd, gates }, user);
const made = [
  ev('asset.add', { asset: 'as_1' }),
  ev('version.add', { deliverable: 'logo', version: 1, asset: 'as_1' }),
];
const note = (id = 'nt_1') => ev('note.add', { note: id, asset: 'as_1', text: 'Too long' }, user);
const reopen = (id = 'nt_1') => ev('run.reopen', { note: id }, user);
const end = () => ev('run.end', {});

describe('run.reopen in the log', () => {
  it('lets the ended run go on with what it held, and names the note until the next end', () => {
    const before = fold([start(), ...made, end()]);
    const opened = reopen();
    const open = fold([start(), ...made, end(), note(), opened]);

    expect(before).toMatchObject({ ended: true, reopened: null });
    expect(open).toMatchObject({ ended: false, reopened: { note: 'nt_1', at: opened.at } });
    expect(open.versions).toEqual(before.versions);
    expect(open.feed.at(-1)?.named).toBe('Run reopened for the note “Too long”');
    expect(fold([start(), ...made, end(), note(), opened, end()])).toMatchObject({
      ended: true,
      reopened: null,
    });
  });

  it.each([
    ['the agent wrote it', [end(), note(), ev('run.reopen', { note: 'nt_1' })]],
    ['the run was stopped', [ev('run.stop', {}, user), end(), note(), reopen()]],
    ['the run has no such note', [end(), reopen('nt_9')]],
    [
      'the note has its answer',
      [note(), ev('note.answer', { note: 'nt_1', text: 'Done.' }), end(), reopen()],
    ],
  ] as [string, KnownEvent[]][])('counts for nothing when %s', (_why, events) => {
    expect(fold([start(), ...made, ...events])).toMatchObject({ ended: true, reopened: null });
  });

  it('asks before the first paid call when the user gave the ended free run a budget', () => {
    const auto = (gate: 'concept-and-budget' | 'storyboard') =>
      ev('gate.resolve', { gate, answer: 'auto' }, { by: 'studio' });
    const free = [start(), auto('concept-and-budget'), auto('storyboard'), ...made, end()];
    const raise = ev('budget.set', { usd: 5 }, user);
    const passes = (events: KnownEvent[]) =>
      (['concept-and-budget', 'storyboard'] as const).map((gate) =>
        isGatePassed(fold(events), gate),
      );

    expect(passes([...free, note(), reopen()])).toEqual([true, true]);
    expect(passes([...free, raise, note(), reopen()])).toEqual([false, false]);
    expect(passes([...free, note(), raise, reopen()])).toEqual([false, false]);
    // A second end does not make the free passes count again, nor does the next round of notes.
    expect(passes([...free, raise, end(), note(), reopen()])).toEqual([false, false]);
    expect(
      passes([...free, raise, end(), note(), reopen(), end(), note('nt_2'), reopen('nt_2')]),
    ).toEqual([false, false]);
  });

  it('asks as well when the budget of the ended run went to $0 and up again', () => {
    const storyboard = ev('gate.resolve', { gate: 'storyboard', answer: 'auto' }, { by: 'studio' });
    const lock = (provider: string) =>
      ev('promise.lock', {
        ...{ provider, model: 'any', length_s: 5, format: '9:16', motion: 'live action' },
      });
    const budget = (usd: number) => ev('budget.set', { usd }, user);
    const passed = (...events: KnownEvent[]) =>
      isGatePassed(
        fold([
          ...[start(5), lock('local'), storyboard, ...made, end(), ...events],
          ...[lock('fal'), note(), reopen()],
        ]),
        'storyboard',
      );

    expect(passed(budget(0), budget(5), end())).toBe(false);
    expect(passed(budget(8), end())).toBe(true);
  });

  it('leaves the time the job lay finished out of the report', () => {
    const at = (minute: number) => ({
      at: new Date(Date.UTC(2026, 0, 5, 10, minute)).toISOString(),
    });
    const events = [
      ev('run.start', { title: 'x', size: 'quick', budget_usd: 0, gates: 'checkpoints' }, at(0)),
      ev('stage.enter', { stage: 'W5' }, at(0)),
      ev('asset.add', { asset: 'as_1' }, at(2)),
      ev('run.end', {}, at(10)),
      ev('note.add', { note: 'nt_1', asset: 'as_1', text: 'Too long' }, { ...user, ...at(50) }),
      ev('run.reopen', { note: 'nt_1' }, { ...user, ...at(50) }),
      ev('run.end', {}, at(55)),
    ];

    expect(wrapReport({ state: fold(events), events, assets: [] }).seconds).toBe(15 * 60);
  });
});

describe('a note of the user', () => {
  let context: WriterContext;

  beforeEach(() => {
    const projectDir = makeTempDir('mycs-reopen-');
    const home = makeTempDir('mycs-reopen-home-');
    context = { projectDir, home, settings: loadSettings({ projectDir, home }).settings };
  });
  afterEach(() => {
    removeTempDir(context.projectDir);
    removeTempDir(context.home);
  });

  const given = (...events: KnownEvent[]) => {
    for (const { run, by, type, data } of events) {
      appendEvent(context.projectDir, { run, by, type, data } as never);
    }
  };
  const types = () => readEvents(context.projectDir).map((event) => event.type);
  const pin = (text = 'Too long') =>
    addNote(context, { run: 'r1', by: 'user', asset: 'as_1', text });

  it('reopens an ended run once, however many notes follow', () => {
    given(start(), ...made, end());

    expect(pin()).toMatchObject({ ok: true, event: { type: 'note.add' } });
    pin('And louder');

    expect(types().slice(-4)).toEqual(['run.end', 'note.add', 'run.reopen', 'note.add']);
  });

  it('is only a note on a run that goes on, and on a stopped one', () => {
    given(start(), ...made);
    pin();
    given(ev('run.stop', {}, user), end());
    pin('Louder');

    expect(types()).not.toContain('run.reopen');
    expect(types().at(-1)).toBe('note.add');
  });

  it('opens the ended run it is older than, once, while it waits for its answer', () => {
    const open = () => reopenForNote(context, 'r1');
    given(start(), ...made, note());
    expect(open()).toBe(false);
    given(end());

    expect(open()).toBe(true);
    expect(open()).toBe(false);

    expect(readEvents(context.projectDir).slice(-2)).toMatchObject([
      { type: 'run.end' },
      { type: 'run.reopen', by: 'user', data: { note: 'nt_1' } },
    ]);
  });

  it.each([
    ['every note has its answer', [ev('note.answer', { note: 'nt_1', text: 'Done.' }), end()]],
    ['the run was stopped', [end(), ev('run.stop', {}, user)]],
  ] as [string, KnownEvent[]][])('opens nothing when %s', (_why, events) => {
    given(start(), ...made, note(), ...events);

    expect(reopenForNote(context, 'r1')).toBe(false);
    expect(types()).not.toContain('run.reopen');
  });

  it('is the only way: the agent is refused with needs_user', () => {
    given(start(), ...made, end(), note());
    const before = types();

    expect(
      writeEvent(context, { run: 'r1', by: 'agent', type: 'run.reopen', data: { note: 'nt_1' } }),
    ).toMatchObject({ refused: true, code: 'needs_user' });
    expect(types()).toEqual(before);
  });
});
