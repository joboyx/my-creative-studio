import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type EventInput,
  type EventOf,
  type KnownEvent,
  type WriterContext,
  appendEvent,
  closeDeadWork,
  finalPassChanges,
  fold,
  loadSettings,
  parseEventLine,
  processOwner,
  readEvents,
  writeEvent,
} from '../../src/core/index.js';
import { type ToolEntry, toolEntry } from '../../src/core/schema/registry.js';
import { rememberSecret } from '../../src/core/secrets.js';
import { type ToolRun, ToolFailure } from '../../src/core/tools/contract.js';
import { runTool } from '../../src/core/tools/runtime.js';
import { workPart } from '../../src/core/tools/work-part.js';
import { SLOW } from '../slow.js';
import { makeTempDir, removeTempDir } from '../temp-dir.js';
import { approvedRun, assetInput, ev } from './builders.js';

const start = (work: string, more: Partial<EventOf<'work.start'>['data']> = {}) =>
  ev('work.start', { work, title: 'Rendering the clip', ...more }, { by: 'studio' });
const end = (work: string, more: Partial<EventOf<'work.end'>['data']> = {}) =>
  ev('work.end', { work, outcome: 'done', ...more }, { by: 'studio' });
const failed = (work: string) => end(work, { outcome: 'failed', reason: 'the disk is full' });

describe('the work records in the log', () => {
  const read = (type: string, data: unknown) => () =>
    parseEventLine(JSON.stringify({ ...ev('say', { text: 'x' }), type, data }), 1);

  it('read back as written, with every optional field left out', () => {
    expect(read('work.start', { work: 'wk_1' })().data).toEqual({ work: 'wk_1' });
    expect(read('work.end', { work: 'wk_1', outcome: 'lost' })().data).toEqual({
      work: 'wk_1',
      outcome: 'lost',
    });
    expect(read('output.show', { asset: 'as_1' })().data).toEqual({ asset: 'as_1' });
    expect(read('output.show', { text: 'A hook' })().data).toEqual({ text: 'A hook' });
  });

  it('refuse an outcome they do not know and a shown result with nothing to show', () => {
    expect(read('work.end', { work: 'wk_1', outcome: 'maybe' })).toThrow('invalid "work.end"');
    expect(read('output.show', { title: 'First look' })).toThrow('invalid "output.show"');
  });
});

describe('the work of a run', () => {
  const run = approvedRun();

  it('is open from its start to its end, several pieces at once in the order they started', () => {
    const state = fold([
      ...run,
      start('wk_a', { part: 'clip-01', tool: 'video.cut' }),
      start('wk_b', { part: 'clip-02' }),
      start('wk_c'),
      end('wk_b'),
      end('wk_c', { outcome: 'dropped', reason: 'another plan' }),
    ]);

    expect(Object.values(state.work)).toEqual([
      expect.objectContaining({ work: 'wk_a', part: 'clip-01', tool: 'video.cut' }),
    ]);
    expect(state.brokenWork).toEqual([]);
  });

  it('keeps what failed or died, until newer work or a newer file for the same part comes', () => {
    const broken = [
      ...run,
      ...['clip-01', 'clip-02', 'clip-03'].map((part, i) => start(`wk_${i}`, { part })),
      failed('wk_0'),
      end('wk_1', { outcome: 'lost', reason: 'its process ended' }),
      failed('wk_2'),
    ];
    const unsettled = (...more: KnownEvent[]) =>
      fold([...broken, ...more])
        .brokenWork.filter((work) => !work.settled)
        .map((work) => work.part);

    expect(fold(broken).brokenWork[1]).toMatchObject({ outcome: 'lost', part: 'clip-02' });
    expect(unsettled()).toEqual(['clip-01', 'clip-02', 'clip-03']);
    expect(
      unsettled(
        start('wk_9', { part: 'clip-01' }),
        ev('asset.add', { asset: 'as_2', slot: 'clip-02' }),
      ),
    ).toEqual(['clip-03']);
    expect(
      unsettled(ev('version.add', { deliverable: 'clip-03', version: 1, asset: 'as_3' })),
    ).toEqual(['clip-01', 'clip-02']);
  });

  it('settles a failure with no part once the same tool runs again, with or without a part', () => {
    const cut = { tool: 'video.cut' };
    const broken = [...run, start('wk_a', cut), failed('wk_a')];
    const settled = (...more: KnownEvent[]) => fold([...broken, ...more]).brokenWork[0]?.settled;

    expect(settled()).toBe(false);
    expect(settled(start('wk_b', { tool: 'audio.mix', part: 'clip-02' }))).toBe(false);
    expect(settled(start('wk_b', { part: 'clip-02' }))).toBe(false);
    expect(settled(start('wk_b', { ...cut, part: 'clip-02' }))).toBe(true);
    // A failure that names its part waits for that part.
    const named = [...run, start('wk_a', { ...cut, part: 'clip-01' }), failed('wk_a')];
    const other = fold([...named, start('wk_b', { ...cut, part: 'clip-02' })]);
    expect(other.brokenWork[0]?.settled).toBe(false);
  });

  it('closes at the end and at the stop of the run, and a late end changes nothing', () => {
    for (const close of ['run.end', 'run.stop'] as const) {
      const state = fold([
        ...run,
        start('wk_a', { part: 'clip-01' }),
        ev(close, {}, { by: 'user' }),
        failed('wk_a'),
        start('wk_b'),
      ]);
      expect(state.work, close).toEqual({});
      expect(state.brokenWork, close).toEqual([]);
    }
  });

  it('never opens a gate, makes a final pass stale or counts as a take, version or pick', () => {
    const passed = [
      ...run,
      ev('asset.add', { asset: 'as_1' }),
      ev('version.add', { deliverable: 'clip-01', version: 1, asset: 'as_1' }),
      ev('gate.open', { gate: 'final', title: 'Deliver?', options: [] }),
      ev('gate.resolve', { gate: 'final', answer: 'approve' }, { by: 'user' }),
    ];
    const before = fold(passed);
    const after = fold([
      ...passed,
      start('wk_a', { part: 'clip-01' }),
      failed('wk_a'),
      start('wk_b', { part: 'clip-01' }),
      ev('output.show', { asset: 'as_1', part: 'clip-01' }),
      ev('output.show', { text: 'A hook', part: 'clip-02' }),
    ]);

    expect(finalPassChanges(after)).toEqual([]);
    for (const key of ['openGates', 'slots', 'versions', 'assets', 'checks', 'stage'] as const) {
      expect(after[key], key).toEqual(before[key]);
    }
    expect(after.shown).toEqual([
      expect.objectContaining({ asset: 'as_1', part: 'clip-01' }),
      expect.objectContaining({ text: 'A hook', part: 'clip-02' }),
    ]);
  });
});

describe('the part a tool run works on', () => {
  const file = (id: string, ...parents: string[]) => ({
    ...assetInput({ parents }),
    v: 1 as const,
    id,
  });
  const records = [
    file('as_source'),
    file('as_take', 'as_source'),
    file('as_sound', 'as_take'),
    file('as_cut', 'as_source'),
    file('as_montage', 'as_take', 'as_cut'),
  ];
  const state = fold([
    ...approvedRun(),
    ev('asset.add', { asset: 'as_take', slot: 'shot-1' }),
    ev('version.add', { deliverable: 'clip-02', version: 1, asset: 'as_cut' }),
  ]);
  const partOf = (call: { part?: string; slot?: string; deliverable?: string; input?: string }) => {
    const { input, deliverable, ...named } = call;
    const source = records.find((record) => record.id === input);
    return workPart(state, records, {
      ...named,
      values: deliverable === undefined ? {} : { deliverable },
      assets: source === undefined ? {} : { source },
    });
  };

  it('is what the call names: --part, then the slot, then the deliverable', () => {
    const input = 'as_cut';
    expect(partOf({ part: 'a', slot: 'b', deliverable: 'c', input })).toBe('a');
    expect(partOf({ slot: 'b', deliverable: 'c', input })).toBe('b');
    expect(partOf({ deliverable: 'c', input })).toBe('c');
  });

  it('is else the part of the file it works on, or of the file that one came from', () => {
    expect(partOf({ input: 'as_cut' })).toBe('clip-02');
    expect(partOf({ input: 'as_take' })).toBe('shot-1');
    expect(partOf({ input: 'as_sound' })).toBe('shot-1');
  });

  it('is not known for a source, and for a file made of several parts', () => {
    expect(partOf({ input: 'as_source' })).toBeUndefined();
    expect(partOf({ input: 'as_montage' })).toBeUndefined();
    expect(partOf({})).toBeUndefined();
  });
});

describe('in a project', SLOW, () => {
  let context: WriterContext;

  beforeEach(() => {
    const projectDir = makeTempDir('mycs-work-');
    const home = makeTempDir('mycs-work-home-');
    context = { projectDir, home, settings: loadSettings({ projectDir, home }).settings };
    given(...approvedRun());
  });

  afterEach(() => {
    removeTempDir(context.projectDir);
    removeTempDir(context.home);
  });

  function given(...events: KnownEvent[]): void {
    for (const { run, by, type, data } of events) {
      appendEvent(context.projectDir, { run, by, type, data } as EventInput);
    }
  }

  const written = () => readEvents(context.projectDir).slice(approvedRun().length);

  describe('a tool run', () => {
    const run = (tool: ToolRun, slot = 'clip-01', checks: ToolEntry['checks'] = []) =>
      runTool(context, {
        run: 'r1',
        tool: {
          entry: toolEntry.parse({
            id: 'test.render',
            capability: 'video.edit',
            description: 'Renders.',
            doing: 'Rendering the clip',
            inputs: {},
            output: 'video',
            deterministic: true,
            checks,
            cost_usd: 0,
            requires: [],
            example: 'mycs run test.render',
          }),
          run: tool,
        },
        values: {},
        assets: {},
        slot,
      });

    it('writes its end after an error, with a short reason and no key, and keeps the error', async () => {
      // The key lies across the place where the reason is cut, so a part of it could stay.
      const key = 'made-up-key-0123456789';
      rememberSecret(key);
      const message = `refused ${'x'.repeat(140)} ${key} and more words\nat line 2`;

      await expect(
        run(() => Promise.reject(new ToolFailure(message, 'try again'))),
      ).rejects.toMatchObject({ message, hint: 'try again' });

      const [started, ended, ...rest] = written();
      expect(rest).toEqual([]);
      expect(started).toMatchObject({
        type: 'work.start',
        data: {
          tool: 'test.render',
          title: 'Rendering the clip',
          part: 'clip-01',
          owner: processOwner(),
        },
      });
      const data = ended?.data as EventOf<'work.end'>['data'];
      expect(data).toMatchObject({
        work: (started?.data as { work: string }).work,
        outcome: 'failed',
      });
      expect(data.reason).toMatch(/^refused .*…$/);
      expect(data.reason).not.toContain('made');
      expect(data.reason!.length).toBeLessThanOrEqual(160);
    });

    it('writes its end after a stop came while it ran, and returns the refusal', async () => {
      const result = await run(async ({ outDir }) => {
        given(ev('run.stop', {}, { by: 'user' }));
        return Promise.resolve({ file: join(outDir, 'out.mp4'), checks: [] });
      });

      expect(result).toMatchObject({ refused: true, code: 'run_stopped' });
      expect(written().map((event) => event.type)).toEqual(['work.start', 'run.stop', 'work.end']);
      expect(written().at(-1)?.data).toMatchObject({ outcome: 'dropped' });
    });

    it('keeps its version for later when the user paused the run while it ran', async () => {
      const result = await run(({ outDir }) => {
        given(ev('run.pause', {}, { by: 'user' }));
        const file = join(outDir, 'out.mp4');
        writeFileSync(file, 'video');
        return Promise.resolve({ file, checks: [], version: 'clip-01' });
      });

      const kept = (written().at(-1)?.data as EventOf<'work.end'>['data']).asset;
      expect(result).toMatchObject({
        refused: true,
        code: 'run_paused',
        message: expect.stringContaining(
          `once the user resumes the run, put it in its slot: mycs asset slot ${kept} clip-01 --run r1, then record it as a version: mycs version add clip-01 --asset ${kept} --run r1.`,
        ),
      });
      expect(written().map((event) => event.type)).toEqual([
        'work.start',
        'run.pause',
        'asset.add',
        'work.end',
      ]);
      expect(written().at(-1)?.data).toMatchObject({ outcome: 'dropped' });
    });

    it.each([
      ['final_missing', 'dropped', 'it waits for your final approval'],
      [
        'final_stale',
        'dropped',
        'something changed after your final approval, so it needs a new one',
      ],
      ['already_delivered', 'dropped', 'a delivered file has this name already'],
      ['delivery_blocked', 'dropped', 'a check or a rejected file holds the delivery back'],
      ['asset_changed', 'failed', 'a file changed on disk after it was recorded'],
    ])(
      'refused by the tool with %s ends as %s, in words for the user',
      async (code, outcome, reason) => {
        const refusal = { refused: true, code, message: 'Run mycs gate open final.' } as const;

        expect(await run(() => Promise.resolve(refusal))).toEqual(refusal);

        expect(written().at(-1)?.data).toMatchObject({ outcome, reason });
      },
    );

    it('that made a file which fails its checks has failed, and names the file', async () => {
      const result = await run(
        ({ outDir }) => {
          const file = join(outDir, 'out.mp4');
          writeFileSync(file, 'video');
          return Promise.resolve({
            file,
            checks: [{ name: 'size', verdict: 'fail', evidence: 'too small' }],
            deliver: { platform: 'reels', deliverable: 'clip-01' },
          });
        },
        'clip-01',
        [{ name: 'size', kind: 'measured' }],
      );

      expect(result).toMatchObject({ refused: true, code: 'delivery_blocked' });
      expect(written().at(-1)?.data).toMatchObject({
        outcome: 'failed',
        reason: 'the file it made did not pass its checks',
        asset: expect.stringMatching(/^as_/),
      });
    });

    it('says a wrong option in plain words in its end, and as it is in the error', async () => {
      const message = '--crop-x 2 is not between 0 and 1';

      await expect(
        run(() => Promise.reject(new ToolFailure(message, 'pass less'))),
      ).rejects.toThrow(message);

      expect(written().at(-1)?.data).toMatchObject({
        reason: 'crop x 2 is not between 0 and 1',
      });
    });

    it('refused before the tool starts writes neither', async () => {
      given(ev('gate.open', { gate: 'storyboard', title: 'Cut these?', options: [] }));

      const result = await run(() => Promise.reject(new Error('it must not start')));

      expect(result).toMatchObject({ refused: true, code: 'gate_open' });
      expect(written().map((event) => event.type)).toEqual(['gate.open']);
    });
  });

  describe('the sweep of dead work', () => {
    const dead = () => {
      const child = spawnSync(process.execPath, ['-e', '0']);
      return { pid: child.pid, host: processOwner().host };
    };

    it('closes the work whose process on this machine ended, once', () => {
      given(start('wk_dead', { owner: dead() }));

      expect(closeDeadWork(context)).toEqual(['wk_dead']);
      expect(closeDeadWork(context)).toEqual([]);

      expect(written().slice(1)).toMatchObject([
        { by: 'studio', type: 'work.end', data: { work: 'wk_dead', outcome: 'lost' } },
      ]);
    });

    it('writes nothing for work that runs, is by hand, is of another machine or has ended', () => {
      given(
        start('wk_live', { owner: processOwner() }),
        start('wk_hand'),
        start('wk_other', { owner: { ...dead(), host: 'another-host' } }),
        start('wk_done', { owner: dead() }),
        end('wk_done'),
      );
      const before = written().length;

      expect(closeDeadWork(context)).toEqual([]);
      expect(written()).toHaveLength(before);
    });

    it('writes its end also while a gate waits for the user', () => {
      given(
        start('wk_dead', { owner: dead() }),
        ev('gate.open', { gate: 'storyboard', title: 'Cut these?', options: [] }),
      );

      expect(closeDeadWork(context)).toEqual(['wk_dead']);
    });
  });

  it('accepts an end while a gate waits, on a paused run and on a stopped or an ended run', () => {
    const states: KnownEvent[] = [
      ev('gate.open', { gate: 'storyboard', title: 'Cut these?', options: [] }),
      ev('run.pause', {}, { by: 'user' }),
      ev('run.stop', {}, { by: 'user' }),
      ev('run.end', {}, { by: 'user' }),
    ];
    given(...states.map((_, i) => start(`wk_${i}`)));
    for (const [i, event] of states.entries()) {
      given(event);
      const data = { work: `wk_${i}`, outcome: 'done' } as const;
      const result = writeEvent(context, { run: 'r1', by: 'agent', type: 'work.end', data });
      expect(result, event.type).toMatchObject({ ok: true });
    }
  });
});
