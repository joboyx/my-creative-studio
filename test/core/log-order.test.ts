import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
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

describe('appendEvent from parallel processes', () => {
  it('writes every event once, with the times in log order', async () => {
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
    const processes = 6;
    const each = 150;

    const exits = Array.from({ length: processes }, (_, index) =>
      exitOf(bundle, [project, String(each), `p${index}`]),
    );
    writeFileSync(join(project, 'start'), '');

    expect(await Promise.all(exits)).toEqual(Array.from({ length: processes }, () => 0));
    const events = readEvents(project);
    expect(events).toHaveLength(processes * each);
    const times = events.map((event) => event.at);
    expect(times).toEqual([...times].sort());
  }, 60_000);
});
