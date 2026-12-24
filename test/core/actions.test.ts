import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { wrapPaths } from '../../src/core/wrap-files.js';
import {
  type EventInput,
  type WriterContext,
  appendEvent,
  controlRun,
  fold,
  loadSettings,
  readEvents,
  resolveGate,
  writeEvent,
} from '../../src/core/index.js';
import { makeTempDir, removeTempDir } from '../temp-dir.js';

let context: WriterContext;

beforeEach(() => {
  const projectDir = makeTempDir('mycs-actions-');
  const home = makeTempDir('mycs-actions-home-');
  context = { projectDir, home, settings: loadSettings({ projectDir, home }).settings };
});

afterEach(() => {
  removeTempDir(context.projectDir);
  removeTempDir(context.home);
});

/**
 * Writes events straight to the log, as earlier commands would have.
 */
function given(...inputs: EventInput[]): void {
  for (const input of inputs) appendEvent(context.projectDir, input);
}

const userStart: EventInput = {
  run: 'r1',
  by: 'user',
  type: 'run.start',
  data: { title: 'Launch cut', size: 'standard', budget_usd: 20, gates: 'checkpoints' },
};

// The wrap report of a run as `mycs end` (or a stop) writes it, or undefined when there is none.
function readWrapFile(run: string): unknown {
  const path = join(context.projectDir, wrapPaths(run).json);
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : undefined;
}

function eventCount(): number {
  return readEvents(context.projectDir).length;
}

describe('resolveGate', () => {
  it('refuses a gate that is not open and writes nothing', () => {
    given(userStart);

    const result = resolveGate(context, {
      run: 'r1',
      gate: 'final',
      answer: 'approve',
      by: 'user',
      via: 'cli',
    });

    expect(result).toMatchObject({ refused: true, code: 'gate_not_open' });
    expect(eventCount()).toBe(1);
  });

  it('refuses an answer that is not an option of the gate', () => {
    given(userStart, {
      run: 'r1',
      by: 'agent',
      type: 'gate.open',
      data: { gate: 'final', title: 'Ship it?', options: ['approve'] },
    });

    const result = resolveGate(context, {
      run: 'r1',
      gate: 'final',
      answer: 'ship',
      by: 'user',
      via: 'page',
    });

    expect(result).toEqual({
      refused: true,
      code: 'answer_not_allowed',
      message:
        '"ship" is not an answer of the final gate; answer with one of: approve, notes, reject.',
    });
    expect(eventCount()).toBe(2);
  });

  it('refuses an agent answer at an ask gate with needs_user, and records the user answer and where it was given', () => {
    given(userStart, {
      run: 'r1',
      by: 'agent',
      type: 'gate.open',
      data: { gate: 'final', title: 'Ship it?', options: ['approve'] },
    });

    const agent = resolveGate(context, {
      run: 'r1',
      gate: 'final',
      answer: 'approve',
      by: 'agent',
      via: 'cli',
    });
    const user = resolveGate(context, {
      run: 'r1',
      gate: 'final',
      answer: 'approve',
      note: 'Looks good',
      by: 'user',
      via: 'page',
      seen: readEvents(context.projectDir).at(-1)!.id,
    });

    expect(agent).toMatchObject({ refused: true, code: 'needs_user' });
    expect(user).toMatchObject({
      ok: true,
      event: {
        by: 'user',
        type: 'gate.resolve',
        data: { gate: 'final', answer: 'approve', note: 'Looks good', via: 'page' },
      },
    });
    expect(fold(readEvents(context.projectDir)).openGates).toEqual([]);
  });

  it('refuses a page pass of the final gate with gate_changed when what ships changed after the event the page showed', () => {
    given(
      userStart,
      { run: 'r1', by: 'studio', type: 'asset.add', data: { asset: 'as_v1' } },
      {
        run: 'r1',
        by: 'agent',
        type: 'version.add',
        data: { deliverable: 'clip-1', version: 1, asset: 'as_v1' },
      },
      {
        run: 'r1',
        by: 'agent',
        type: 'gate.open',
        data: { gate: 'final', title: 'Ship clip-1?', options: ['approve'] },
      },
    );
    const shown = readEvents(context.projectDir).at(-1)!.id;
    // While the final gate waits, the agent picks an asset and records a check.
    given(
      { run: 'r1', by: 'studio', type: 'asset.add', data: { asset: 'as_other' } },
      {
        run: 'r1',
        by: 'agent',
        type: 'asset.status',
        data: { asset: 'as_other', status: 'picked' },
      },
    );
    const answer = (seen: string) =>
      resolveGate(context, {
        run: 'r1',
        gate: 'final',
        answer: 'approve',
        by: 'user',
        via: 'page',
        seen,
      });

    const stale = answer(shown);
    const reject = resolveGate(context, {
      run: 'r1',
      gate: 'final',
      answer: 'reject',
      by: 'user',
      via: 'page',
      seen: shown,
    });

    expect(stale).toEqual({
      refused: true,
      code: 'gate_changed',
      message:
        'The run changed after the page showed it: as_other was picked. Your answer was not recorded: look at the run as it is now, then answer the final gate again.',
    });
    // A rejection passes nothing, so it needs no fresh view.
    expect(reject).toMatchObject({ ok: true });
  });

  it('refuses a page pass of the final gate that does not say which event the page showed, and takes the CLI relay without one', () => {
    given(userStart, {
      run: 'r1',
      by: 'agent',
      type: 'gate.open',
      data: { gate: 'final', title: 'Ship it?', options: ['approve'] },
    });
    const pass = (via: 'page' | 'cli') =>
      resolveGate(context, { run: 'r1', gate: 'final', answer: 'approve', by: 'user', via });

    const page = pass('page');
    const relay = pass('cli');

    expect(page).toMatchObject({
      refused: true,
      code: 'gate_changed',
      message: expect.stringContaining('did not say which event it showed last'),
    });
    expect(relay).toMatchObject({ ok: true });
  });

  it('records a page pass of the final gate when nothing that ships changed after the event the page showed', () => {
    given(userStart, {
      run: 'r1',
      by: 'agent',
      type: 'gate.open',
      data: { gate: 'final', title: 'Ship it?', options: ['approve'] },
    });
    const shown = readEvents(context.projectDir).at(-1)!.id;
    given({ run: 'r1', by: 'agent', type: 'say', data: { text: 'Waiting for you.' } });

    const result = resolveGate(context, {
      run: 'r1',
      gate: 'final',
      answer: 'approve',
      by: 'user',
      via: 'page',
      seen: shown,
    });

    expect(result).toMatchObject({ ok: true });
  });
});

describe('controlRun', () => {
  const notRunCheck: EventInput = {
    run: 'r1',
    by: 'studio',
    type: 'check',
    data: { id: 'ck_loud', kind: 'measured', name: 'loudness', verdict: 'not_run' },
  };
  // The independent review a standard run needs before it can end.
  const passedReview: EventInput = {
    run: 'r1',
    by: 'agent',
    type: 'check',
    data: { id: 'ck_review', kind: 'reviewed', name: 'reviewer', verdict: 'pass' },
  };

  it('refuses to end a standard run with no review and writes nothing', () => {
    given(userStart);

    const result = controlRun(context, { run: 'r1', action: 'end', by: 'user' });

    expect(result).toMatchObject({ refused: true, code: 'review_missing' });
    expect(eventCount()).toBe(1);
  });

  it('refuses to end the run while a check blocks delivery and writes nothing', () => {
    given(userStart, passedReview, notRunCheck);

    const result = controlRun(context, { run: 'r1', action: 'end', by: 'user' });

    expect(result).toMatchObject({ refused: true, code: 'delivery_blocked' });
    expect(eventCount()).toBe(3);
  });

  it('ends the run once the user accepts the check that did not run', () => {
    given(userStart, passedReview, notRunCheck, {
      run: 'r1',
      by: 'agent',
      type: 'gate.open',
      data: { gate: 'final', title: 'Ship it?', options: ['approve', 'accept-not-run'] },
    });
    resolveGate(context, {
      run: 'r1',
      gate: 'final',
      answer: 'accept-not-run',
      by: 'user',
      via: 'cli',
    });

    const result = controlRun(context, { run: 'r1', action: 'end', by: 'agent' });

    expect(result).toMatchObject({ ok: true, event: { type: 'run.end' } });
  });

  it('refuses the agent resuming the user pause, and lets the user resume it', () => {
    given(userStart);
    controlRun(context, { run: 'r1', action: 'pause', by: 'user', reason: 'Lunch' });

    const agent = controlRun(context, { run: 'r1', action: 'resume', by: 'agent' });
    const user = controlRun(context, { run: 'r1', action: 'resume', by: 'user' });

    expect(agent).toMatchObject({ refused: true, code: 'needs_user' });
    expect(user).toMatchObject({ ok: true, event: { type: 'run.resume', by: 'user' } });
    expect(fold(readEvents(context.projectDir)).paused).toBe(false);
  });

  it("holds an upload on the user's pause also on the user's earlier go, on a run with a budget", () => {
    given(userStart);
    controlRun(context, { run: 'r1', action: 'pause', by: 'user' });

    const upload = writeEvent(context, {
      run: 'r1',
      by: 'user',
      type: 'upload.start',
      data: { asset: 'as_file', platform: 'youtube', privacy: 'private' },
    });

    expect(upload).toMatchObject({ refused: true, code: 'run_paused' });
    expect(eventCount()).toBe(2);
  });

  it.each(['agent', 'studio'] as const)(
    'does not hold local work on a pause by the %s, only on one by the user',
    (by) => {
      given(userStart);
      const enter = () =>
        writeEvent(context, { run: 'r1', by: 'agent', type: 'stage.enter', data: { stage: 'W0' } });
      controlRun(context, { run: 'r1', action: 'pause', by });

      expect(enter()).toMatchObject({ ok: true });
    },
  );

  it('names the pause before a gate that waits, and the gate after the resume', () => {
    given(userStart, {
      run: 'r1',
      by: 'agent',
      type: 'gate.open',
      data: { gate: 'final', title: 'Ship it?', options: ['approve'] },
    });
    const end = () => controlRun(context, { run: 'r1', action: 'end', by: 'agent' });
    controlRun(context, { run: 'r1', action: 'pause', by: 'user' });

    expect(end()).toMatchObject({ refused: true, code: 'run_paused' });
    controlRun(context, { run: 'r1', action: 'resume', by: 'user' });
    expect(end()).toMatchObject({ refused: true, code: 'gate_open' });
  });

  it('refuses the agent a stop, since a stop cannot be undone, and writes nothing', () => {
    given(userStart);

    const result = controlRun(context, { run: 'r1', action: 'stop', by: 'agent', reason: 'Stuck' });

    expect(result).toEqual({
      refused: true,
      code: 'needs_user',
      message:
        'A stop is final: a stopped run cannot be resumed and delivers nothing more, so only the user stops a run. To hold the work, pause it (mycs pause --reason "<why>") and ask the user; to stop, ask the user, then run it again with --by user and the user\'s own answer: mycs stop --by user --reason "<their reason>".',
    });
    expect(eventCount()).toBe(1);
  });

  it('refuses a resume of a stopped run, also for the user, and names a new run as the next step', () => {
    given(userStart);
    controlRun(context, { run: 'r1', action: 'stop', by: 'user', reason: 'Wrong talk' });

    const result = controlRun(context, { run: 'r1', action: 'resume', by: 'user' });

    expect(result).toEqual({
      refused: true,
      code: 'run_stopped',
      message:
        'The run r1 is stopped, and a stop is final: it cannot be resumed. To go on with the job, start a new run: mycs run start --title "<title>" --size <size>.',
    });
    expect(eventCount()).toBe(2);
  });

  it('closes the open gates when the run stops, and opens none after', () => {
    given(userStart, {
      run: 'r1',
      by: 'agent',
      type: 'gate.open',
      data: { gate: 'final', title: 'Ship it?', options: ['approve'] },
    });

    controlRun(context, { run: 'r1', action: 'stop', by: 'user' });
    const reopen = writeEvent(context, {
      run: 'r1',
      by: 'agent',
      type: 'gate.open',
      data: { gate: 'final', title: 'Ship it now?', options: ['approve'] },
    });

    expect(fold(readEvents(context.projectDir))).toMatchObject({ stopped: true, openGates: [] });
    expect(reopen).toMatchObject({ refused: true, code: 'run_stopped' });
  });

  it('refuses every write that makes output on a stopped run, also for the user, and the end', () => {
    given(userStart);
    controlRun(context, { run: 'r1', action: 'stop', by: 'user', reason: 'Wrong talk' });
    const write = (input: Omit<EventInput, 'run' | 'by'>) =>
      writeEvent(context, { run: 'r1', by: 'user', ...input } as EventInput);

    const refusals = [
      write({ type: 'asset.add', data: { asset: 'as_take', slot: 'clip-1' } }),
      write({
        type: 'asset.add',
        data: { asset: 'as_file', deliver: { platform: 'reels', deliverable: 'clip-1' } },
      }),
      write({ type: 'version.add', data: { deliverable: 'clip-1', version: 1, asset: 'as_v1' } }),
      write({
        type: 'upload.start',
        data: { asset: 'as_file', platform: 'youtube', privacy: 'private' },
      }),
      controlRun(context, { run: 'r1', action: 'end', by: 'user' }),
    ];

    for (const result of refusals) {
      expect(result).toMatchObject({ refused: true, code: 'run_stopped' });
    }
    expect(refusals.at(-1)).toMatchObject({
      message: expect.stringContaining(
        'The run r1 is stopped, and a stop is final: it delivers nothing more and does not end',
      ),
    });
    expect(eventCount()).toBe(2);
    // A plain source ships nowhere, so it is not output.
    expect(write({ type: 'asset.add', data: { asset: 'as_source' } })).toMatchObject({ ok: true });
  });

  it('writes the wrap report at the stop, since a stopped run does not end', () => {
    given(userStart);

    controlRun(context, { run: 'r1', action: 'stop', by: 'user', reason: 'Wrong talk' });

    expect(readWrapFile('r1')).toMatchObject({ state: 'stopped' });
  });

  it('writes the reason of a stop', () => {
    given(userStart);

    const result = controlRun(context, { run: 'r1', action: 'stop', by: 'user', reason: 'Done' });

    expect(result).toMatchObject({
      ok: true,
      event: { type: 'run.stop', data: { reason: 'Done' } },
    });
  });
});
