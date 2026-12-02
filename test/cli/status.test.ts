import { afterEach, describe, expect, it } from 'vitest';
import { registerStatus } from '../../src/cli/commands/status.js';
import { join } from 'node:path';
import {
  type EventInput,
  type KnownEvent,
  appendEvent,
  initProject,
} from '../../src/core/index.js';
import { approvedRun, sampleRun, tempProject } from '../core/builders.js';
import { runCommand } from './harness.js';

const cleanups: (() => void)[] = [];

function project(events: KnownEvent[] = []): string {
  const { dir, cleanup } = tempProject();
  cleanups.push(cleanup);
  for (const { run, by, type, data } of events) {
    appendEvent(dir, { run, by, type, data } as EventInput);
  }
  return dir;
}

function withRun(events: KnownEvent[], run: string): KnownEvent[] {
  return events.map((event) => ({ ...event, run }));
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

describe('mycs status', () => {
  it('prints the waiting gate, spend and stop of the latest run as JSON', async () => {
    const dir = project([...withRun(approvedRun(), 'r0'), ...sampleRun()]);

    const result = await runCommand(registerStatus, ['status', '--json', '--project', dir]);

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      run: 'r1',
      waiting: [{ gate: 'pilot-take', title: 'Pilot take for shot 2 is ready' }],
      spend: { settled: 4.8, reserved: 1.2, budget: 20, left: 14 },
      stop: null,
      counts: { events: 24, assets: 1 },
    });
  });

  it('reports the run named by --run', async () => {
    const dir = project([...withRun(approvedRun(), 'r0'), ...sampleRun()]);

    const result = await runCommand(registerStatus, [
      'status',
      '--json',
      '--project',
      dir,
      '--run',
      'r0',
    ]);

    expect(JSON.parse(result.stdout)).toMatchObject({
      run: 'r0',
      waiting: [],
      counts: { events: 4 },
    });
  });

  it('says there is no run yet in a project with no log', async () => {
    const dir = project();
    initProject(dir);

    const json = await runCommand(registerStatus, ['status', '--json', '--project', dir]);
    const text = await runCommand(registerStatus, ['status', '--project', dir]);

    expect(json).toEqual({ stdout: '{"run":null}\n', stderr: '', exitCode: 0 });
    expect(text).toEqual({
      stdout: 'No run yet: start one with mycs run start\n',
      stderr: '',
      exitCode: 0,
    });
  });

  it('fails on a --run id that is not in the log', async () => {
    const dir = project(sampleRun());

    const result = runCommand(registerStatus, ['status', '--project', dir, '--run', 'r9']);

    await expect(result).rejects.toMatchObject({
      name: 'CliError',
      message: expect.stringContaining('no run "r9"'),
      hint: expect.stringContaining('r1'),
    });
  });

  it('fails on a project folder that does not exist', async () => {
    const missing = join(project(), 'no-such-project');

    const result = runCommand(registerStatus, ['status', '--project', missing]);

    await expect(result).rejects.toMatchObject({
      name: 'CliError',
      hint: `run mycs init ${missing} first`,
    });
  });

  it('starts the human summary with the waiting gate', async () => {
    const dir = project(sampleRun());

    const result = await runCommand(registerStatus, ['status', '--project', dir]);

    expect(result.stdout.split('\n')[0]).toMatch(/^Waiting: pilot-take: /);
  });
});
