import { spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appendEvent, fold, processOwner, readEvents } from '../src/core/index.js';
import { FAKE_TOOL_BUNDLE, cliRunner } from './cli/bundle.js';
import { SLOW } from './slow.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

/*
 * The work done by hand, the early results and a killed tool, through the built CLI (the test
 * bundle: the real CLI plus the fake tools).
 */

let project: string;
let home: string;
let run: string;

beforeEach(() => {
  project = makeTempDir('mycs-work-');
  home = makeTempDir('mycs-home-');
  cli.ok('init');
  run = cli.ok('run', 'start', '--title', 'Bakery tips', '--size', 'quick')['run'] as string;
});

afterEach(() => {
  removeTempDir(project);
  removeTempDir(home);
});

const cli = cliRunner({ project: () => project, home: () => home, bundle: FAKE_TOOL_BUNDLE });

const state = () => fold(readEvents(project), run);
const last = () => readEvents(project).at(-1);

function addSource(): string {
  writeFileSync(join(project, 'sources', 'talk.txt'), 'A public-domain talk, as text.');
  return cli.ok('asset', 'add', 'sources/talk.txt', '--licence', 'own', '--source', 'test')[
    'asset_id'
  ] as string;
}

async function until(done: () => boolean): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!done()) {
    if (Date.now() > deadline) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

describe('mycs work', SLOW, () => {
  it('starts work by hand with no owner, prints its id and ends it', () => {
    const work = cli.ok('work', 'start', 'Writing the hooks', '--part', 'clip-01')['work'];

    expect(work).toMatch(/^wk_/);
    expect(last()).toMatchObject({
      by: 'agent',
      type: 'work.start',
      data: { work, title: 'Writing the hooks', part: 'clip-01' },
    });
    expect(last()?.data).not.toHaveProperty('owner');

    expect(cli.ok('work', 'end', work as string)).toMatchObject({ work, outcome: 'done' });
    expect(last()?.data).toEqual({ work, outcome: 'done' });
  });

  it('ends work as failed or dropped, with the reason', () => {
    const begin = () => cli.ok('work', 'start', 'Drawing the cover')['work'] as string;
    const failed = begin();
    cli.ok('work', 'end', failed, '--failed', '--why', 'The font has no such letter');
    expect(last()?.data).toEqual({
      work: failed,
      outcome: 'failed',
      reason: 'The font has no such letter',
    });
    const dropped = begin();
    cli.ok('work', 'end', dropped, '--dropped');
    expect(last()?.data).toEqual({ work: dropped, outcome: 'dropped' });
  });

  it('fails with a hint for work that is not open, and writes nothing', () => {
    const open = cli.ok('work', 'start', 'Drawing the cover')['work'] as string;
    const done = cli.ok('work', 'start', 'Writing the hooks')['work'] as string;
    cli.ok('work', 'end', done);
    const before = readEvents(project).length;

    for (const id of [done, 'wk_unknown']) {
      const result = cli.text('work', 'end', id);
      expect(result.status).toBe(1);
      expect(JSON.parse(result.stderr)).toEqual({
        error: `work "${id}" is not open in run ${run}`,
        hint: `open work: ${open}`,
      });
    }
    expect(readEvents(project)).toHaveLength(before);
  });

  it('does not end the work of a running tool, and does not offer its id', () => {
    const byHand = cli.ok('work', 'start', 'Drawing the cover')['work'] as string;
    const tool = 'wk_tool';
    appendEvent(project, {
      run,
      by: 'studio',
      type: 'work.start',
      data: { work: tool, tool: 'video.cut', title: 'Cutting the video', owner: processOwner() },
    });
    const error = (id: string) => {
      const result = cli.text('work', 'end', id);
      expect(result.status).toBe(1);
      return JSON.parse(result.stderr) as unknown;
    };

    expect(error(tool)).toEqual({
      error: `work "${tool}" is not open in run ${run}`,
      hint: 'a running tool does this work and ends it by itself',
    });
    expect(error('wk_unknown')).toMatchObject({ hint: `open work: ${byHand}` });
    cli.ok('work', 'end', byHand);
    expect(error('wk_unknown')).toMatchObject({
      hint: 'no work by hand is open: start some with mycs work start <words>',
    });
    expect(Object.keys(state().work)).toEqual([tool]);
  });

  it('refuses new work on a stopped and on an ended run, and still ends the open work', () => {
    for (const [close, code] of [
      ['run.stop', 'run_stopped'],
      ['run.end', 'run_closed'],
    ] as const) {
      const open = cli.ok('work', 'start', 'Writing the hooks')['work'] as string;
      appendEvent(project, { run, by: 'user', type: close, data: {} });

      expect(cli.json('work', 'start', 'One more')).toMatchObject({
        status: 3,
        json: { refused: true, code },
      });
      expect(cli.ok('work', 'end', open)).toMatchObject({ outcome: 'done' });

      run = cli.ok('run', 'start', '--title', 'Next', '--size', 'quick')['run'] as string;
    }
  });
});

describe('mycs show', SLOW, () => {
  it('shows a file of the run or a text, and makes no take, version or pick', () => {
    const asset = addSource();
    const { slots, versions, assets } = state();

    cli.ok('show', asset, '--part', 'clip-01', '--title', 'First look');
    cli.ok('show', '--text', 'Hook: bread needs time');

    expect(state().shown).toMatchObject([
      { asset, part: 'clip-01', title: 'First look' },
      { text: 'Hook: bread needs time' },
    ]);
    expect(state()).toMatchObject({ slots, versions, assets });
  });

  it('fails for an asset the run does not have, for nothing to show and for two results', () => {
    const asset = addSource();
    const before = readEvents(project).length;

    for (const args of [['as_unknown'], [], [asset, '--text', 'A hook']]) {
      const result = cli.text('show', ...args);
      expect(result.status, args.join(' ')).toBe(1);
      expect(JSON.parse(result.stderr)).toHaveProperty('hint');
    }
    expect(readEvents(project)).toHaveLength(before);
  });
});

describe('a tool run', SLOW, () => {
  it('names the part of --part, also for a tool that only informs', () => {
    const source = addSource();
    cli.ok('run', 'test.fake', '--source', source, '--part', 'clip-07');
    const started = readEvents(project).find((event) => event.type === 'work.start');
    expect(started?.data).toMatchObject({ tool: 'test.fake', part: 'clip-07' });
    // It is information: the file is no take of that part.
    expect(state().slots).toEqual({});
  });

  it('that was killed is closed by the next run start', async () => {
    const source = addSource();
    const child = spawn(
      process.execPath,
      [FAKE_TOOL_BUNDLE, 'run', 'test.slow', '--source', source, '--release', 'work/go'],
      { cwd: project, env: { ...process.env, MY_CREATIVE_STUDIO_HOME: home }, stdio: 'ignore' },
    );
    const gone = new Promise((resolve) => child.once('exit', resolve));
    await until(() => existsSync(join(project, 'work', 'go.started')));
    expect(Object.values(state().work)).toMatchObject([
      { tool: 'test.slow', owner: { pid: child.pid } },
    ]);
    child.kill('SIGKILL');
    await gone;

    cli.ok('run', 'start', '--title', 'Next', '--size', 'quick');

    expect(state().work).toEqual({});
    expect(state().brokenWork).toMatchObject([{ tool: 'test.slow', outcome: 'lost' }]);
  });
});
