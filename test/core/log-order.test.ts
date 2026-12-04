import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { afterEach, describe, expect, it } from 'vitest';
import { initProject, readEvents } from '../../src/core/index.js';
import { makeTempDir, removeTempDir } from '../temp-dir.js';

/*
 * Several processes append to one event log at the same time, as the jobs of `mycs batch` do.
 * Each process is a small bundle of the real `appendEvent` (test/fixtures/appender/main.ts).
 */

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) removeTempDir(dir);
});

function exitOf(file: string, args: string[]): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [file, ...args], { stdio: 'inherit' });
    child.on('error', reject);
    child.on('exit', resolve);
  });
}

/**
 * Builds the appender, starts one process per entry of `behind` (how many milliseconds its clock
 * runs behind) with `name`, lets them run at once, and returns the project folder once all exited
 * with 0.
 */
async function runAppenders(name: string, each: number, behind: number[]): Promise<string> {
  const top = makeTempDir('mycs-log-order-');
  dirs.push(top);
  const bundle = join(top, 'appender.mjs');
  await build({
    entryPoints: [fileURLToPath(new URL('../fixtures/appender/main.ts', import.meta.url))],
    outfile: bundle,
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    logLevel: 'warning',
  });
  const project = join(top, 'project');
  initProject(project);

  const exits = behind.map((ms, index) =>
    exitOf(bundle, [project, String(each), `${name}${index}`, String(ms)]),
  );
  writeFileSync(join(project, 'start'), '');

  expect(await Promise.all(exits)).toEqual(behind.map(() => 0));
  return project;
}

describe('appendEvent from parallel processes', () => {
  it('writes every event once, with the times in log order', async () => {
    const project = await runAppenders('p', 150, [0, 0, 0, 0, 0, 0]);

    const events = readEvents(project);
    expect(events).toHaveLength(6 * 150);
    const times = events.map((event) => event.at);
    expect(times).toEqual([...times].sort());
  }, 60_000);

  it('keeps the times in log order when the clocks of the processes differ', async () => {
    // Half the processes run 50 ms behind, more than the clocks of two Windows processes differ.
    const project = await runAppenders('p', 100, [0, 50, 0, 50]);

    const events = readEvents(project);
    expect(events).toHaveLength(4 * 100);
    const times = events.map((event) => event.at);
    expect(times).toEqual([...times].sort());
  }, 60_000);
});

describe('withLogLock from parallel processes', () => {
  it('lets one process at a time in: no update of a shared counter is lost', async () => {
    const project = await runAppenders('count', 200, [0, 0, 0, 0, 0, 0]);

    expect(readFileSync(join(project, 'counter'), 'utf8')).toBe(String(6 * 200));
  }, 60_000);
});
