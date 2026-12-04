import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ASSETS_FILE,
  EVENTS_FILE,
  RunFormatError,
  appendAsset,
  appendEvent,
  initProject,
  readAssets,
  readEvents,
} from '../../src/core/index.js';
import { assetInput, ev, tempProject } from './builders.js';

const cleanups: (() => void)[] = [];

function project(): string {
  const { dir, cleanup } = tempProject();
  cleanups.push(cleanup);
  initProject(dir);
  return dir;
}

function writeLog(dir: string, lines: unknown[]): void {
  const text = lines.map((line) => (typeof line === 'string' ? line : JSON.stringify(line)));
  writeFileSync(join(dir, EVENTS_FILE), `${text.join('\n')}\n`);
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

describe('appendEvent and readEvents', () => {
  it('appends one line per event and reads the events back in order', () => {
    const dir = project();

    const first = appendEvent(dir, {
      run: 'r1',
      by: 'agent',
      type: 'run.start',
      data: { title: 'Launch cut', size: 'quick', budget_usd: 5, gates: 'checkpoints' },
    });
    const second = appendEvent(dir, {
      run: 'r1',
      by: 'user',
      type: 'gate.resolve',
      data: { gate: 'brief', answer: 'approve' },
    });

    expect(first).toMatchObject({ v: 1, run: 'r1', by: 'agent', type: 'run.start' });
    expect(first.id).toMatch(/^ev_[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(new Date(first.at).toISOString()).toBe(first.at);
    expect(readFileSync(join(dir, EVENTS_FILE), 'utf8').split('\n')).toHaveLength(3);
    expect(readEvents(dir)).toEqual([first, second]);
  });

  it('never stamps an event before the last one, also after a long last line', () => {
    const dir = project();
    vi.useFakeTimers({ now: new Date('2026-05-01T10:00:00.500Z') });
    try {
      // Longer than one read of the tail, with characters of several bytes across its edges.
      appendEvent(dir, { run: 'r1', by: 'agent', type: 'say', data: { text: 'é…'.repeat(3000) } });
      vi.setSystemTime(new Date('2026-05-01T10:00:00.200Z'));

      const next = appendEvent(dir, { run: 'r1', by: 'agent', type: 'say', data: { text: 'ok' } });

      expect(next.at).toBe('2026-05-01T10:00:00.500Z');
      expect(readEvents(dir).map((event) => event.at)).toEqual([
        '2026-05-01T10:00:00.500Z',
        '2026-05-01T10:00:00.500Z',
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects a known type with invalid data and writes nothing', () => {
    const dir = project();

    const append = () =>
      appendEvent(dir, {
        run: 'r1',
        by: 'studio',
        type: 'check',
        // @ts-expect-error the verdict is not one of pass, fail, not_run
        data: { id: 'ck_1', kind: 'measured', name: 'duration', verdict: 'ok' },
      });

    expect(append).toThrow(RunFormatError);
    expect(append).toThrow(/"check" event.*data\.verdict/);
    expect(readEvents(dir)).toEqual([]);
  });

  it('rejects a type this version does not know', () => {
    const dir = project();

    // @ts-expect-error the type is not a known event type
    const append = () => appendEvent(dir, { run: 'r1', by: 'agent', type: 'shot.plan', data: {} });

    expect(append).toThrow(/unknown event type "shot.plan"/);
  });

  it('creates the studio folder when the project folder has none yet', () => {
    const { dir, cleanup } = tempProject();
    cleanups.push(cleanup);

    appendEvent(dir, { run: 'r1', by: 'agent', type: 'say', data: { text: 'Hello' } });

    expect(readEvents(dir)).toMatchObject([{ type: 'say', data: { text: 'Hello' } }]);
  });

  it('reads a missing log as no events', () => {
    expect(readEvents(project())).toEqual([]);
  });

  it('keeps an event of an unknown type with a valid envelope', () => {
    const dir = project();
    const known = ev('say', { text: 'Before' });
    const future = { ...ev('say', { text: 'x' }), type: 'shot.plan', data: { shots: [1, 2] } };
    writeLog(dir, [known, future]);

    expect(readEvents(dir)).toEqual([known, future]);
  });

  it('names the line number of a line that is not JSON', () => {
    const dir = project();
    writeLog(dir, [ev('say', { text: 'ok' }), '{"v":1,', ev('say', { text: 'ok' })]);

    const read = () => readEvents(dir);

    expect(read).toThrow(RunFormatError);
    expect(read).toThrow(/^line 2: not valid JSON$/);
  });

  it('names the line number of a line with an invalid envelope', () => {
    const dir = project();
    writeLog(dir, [ev('say', { text: 'ok' }), { ...ev('say', { text: 'ok' }), v: 2 }]);

    expect(() => readEvents(dir)).toThrow(/^line 2: invalid event: .*v/);
  });

  it('names the line number of a known type with invalid data', () => {
    const dir = project();
    const bad = { ...ev('stage.enter', { stage: 'W1' }), data: { stage: 'W9' } };
    writeLog(dir, [ev('say', { text: 'ok' }), ev('say', { text: 'ok' }), bad]);

    let error: unknown;
    try {
      readEvents(dir);
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(RunFormatError);
    expect(error).toMatchObject({ line: 3 });
    expect((error as Error).message).toMatch(/^line 3: invalid "stage.enter" event: .*data\.stage/);
  });
});

describe('appendAsset and readAssets', () => {
  it('assigns an id when the record has none and reads the record back', () => {
    const dir = project();

    const record = appendAsset(dir, assetInput());

    expect(record.id).toMatch(/^as_[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(record.v).toBe(1);
    expect(readAssets(dir)).toEqual([record]);
  });

  it('keeps the id the writer gives', () => {
    const dir = project();

    const record = appendAsset(dir, assetInput({ id: 'as_7f3c', parents: ['as_51aa'] }));

    expect(record).toMatchObject({ id: 'as_7f3c', parents: ['as_51aa'] });
    expect(readFileSync(join(dir, ASSETS_FILE), 'utf8').trim().split('\n')).toHaveLength(1);
  });

  it('rejects a record with an invalid hash and writes nothing', () => {
    const dir = project();

    expect(() => appendAsset(dir, assetInput({ hash: 'md5:abc' }))).toThrow(
      /invalid asset record: .*hash/,
    );
    expect(readAssets(dir)).toEqual([]);
  });

  it('reads missing asset records as none', () => {
    expect(readAssets(project())).toEqual([]);
  });
});
