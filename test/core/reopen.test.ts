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

  it('is the only way: the agent is refused with needs_user', () => {
    given(start(), ...made, end(), note());
    const before = types();

    expect(
      writeEvent(context, { run: 'r1', by: 'agent', type: 'run.reopen', data: { note: 'nt_1' } }),
    ).toMatchObject({ refused: true, code: 'needs_user' });
    expect(types()).toEqual(before);
  });
});
