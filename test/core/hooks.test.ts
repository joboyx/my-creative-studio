import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { appendEvent, initProject, onEventAppended, readEvents } from '../../src/core/index.js';
import { matchHooks, startHooks } from '../../src/core/hooks/index.js';
import type { Settings } from '../../src/core/settings/index.js';
import { SLOW } from '../slow.js';
import { ev, tempProject } from './builders.js';

// The hook runner is the CLI bundle's hidden mode; the global setup builds the bundle.
const bundle = fileURLToPath(new URL('../../dist/mycs.mjs', import.meta.url));

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

/*
 * A plain node process cannot import the TypeScript source, so the short-lived process test
 * imports the core from a bundle made here.
 */
const coreDir = tempProject();
const coreBundle = join(coreDir.dir, 'core.mjs');

beforeAll(async () => {
  await build({
    stdin: {
      contents: [
        "export { appendEvent } from './src/core/log.ts';",
        "export { startHooks } from './src/core/hooks/index.ts';",
      ].join('\n'),
      resolveDir: fileURLToPath(new URL('../..', import.meta.url)),
      loader: 'ts',
    },
    outfile: coreBundle,
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    logLevel: 'warning',
  });
});

afterAll(() => coreDir.cleanup());

function project(): string {
  const { dir, cleanup } = tempProject();
  cleanups.push(cleanup);
  initProject(dir);
  return dir;
}

/*
 * Hook commands are node scripts written to the temp folder, so they run the same through
 * /bin/sh and cmd.exe.
 */
function nodeCommand(dir: string, name: string, source: string, ...args: string[]): string {
  const script = join(dir, name);
  writeFileSync(script, source);
  return [process.execPath, script, ...args].map((part) => `"${part}"`).join(' ');
}

// A studio home folder that does not exist yet; the hook runner creates it.
function studioHome(): string {
  return join(project(), 'studio-home');
}

function hooksOn(dir: string, hooks: Settings['hooks'], hook_timeout_s = 10, home = studioHome()) {
  cleanups.push(
    startHooks({ projectDir: dir, home, settings: { hooks, hook_timeout_s }, entry: bundle }),
  );
}

async function waitFor(check: () => boolean, ms = 4000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function warnings(dir: string) {
  return readEvents(dir).filter((event) => event.type === 'warn');
}

const CAPTURE = `
import { readFileSync, writeFileSync } from 'node:fs';
const stdin = readFileSync(0, 'utf8');
writeFileSync(process.argv[2], JSON.stringify({
  stdin,
  cwd: process.cwd(),
  projectDir: process.env.MYCS_PROJECT_DIR,
  eventType: process.env.MYCS_EVENT_TYPE,
}));
`;

describe('matchHooks', () => {
  const hooks = { 'gate.open': 'notify-me', '*': 'log-all' };

  it('returns the hook for the exact type, then the * hook', () => {
    const matched = matchHooks(
      hooks,
      ev('gate.open', { gate: 'brief', title: 'Brief', options: [] }),
    );

    expect(matched.map(({ command }) => command)).toEqual(['notify-me', 'log-all']);
  });

  it('returns only the * hook for another type', () => {
    expect(matchHooks(hooks, ev('say', { text: 'Hi' })).map(({ command }) => command)).toEqual([
      'log-all',
    ]);
  });

  it('returns no hook for a warning about a hook', () => {
    const warn = ev('warn', { source: 'hook:gate.open', message: 'failed' }, { by: 'studio' });

    expect(matchHooks(hooks, warn)).toEqual([]);
  });
});

describe('onEventAppended', () => {
  it('keeps the event when a listener throws, and turns the error into a warning', () => {
    const dir = project();
    // The warning is expected; the spy keeps it out of the test output.
    const warn = vi.spyOn(process, 'emitWarning').mockImplementation(() => {});
    cleanups.push(
      onEventAppended(() => {
        throw new Error('listener broke');
      }),
      () => warn.mockRestore(),
    );

    const event = appendEvent(dir, { run: 'r1', by: 'agent', type: 'say', data: { text: 'Hi' } });

    expect(readEvents(dir)).toEqual([event]);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'listener broke' }),
      'EventListenerError',
    );
  });
});

describe('startHooks', SLOW, () => {
  it('gives the command the event JSON on stdin, the studio home as cwd and the env', async () => {
    const dir = project();
    const home = studioHome();
    const out = join(dir, 'work', 'hook-out.json');
    hooksOn(dir, { 'gate.open': nodeCommand(dir, 'capture.mjs', CAPTURE, out) }, 10, home);

    const event = appendEvent(dir, {
      run: 'r1',
      by: 'agent',
      type: 'gate.open',
      data: { gate: 'brief', title: 'Approve the brief?', options: ['approve'] },
    });
    await waitFor(() => existsSync(out));

    const seen = JSON.parse(readFileSync(out, 'utf8'));
    expect(JSON.parse(seen.stdin)).toEqual(event);
    // One line with its newline, so line-based tools (read, jq -c) take it as it is.
    expect(seen.stdin.endsWith('}\n')).toBe(true);
    // The project folder is never the cwd: cmd.exe would find a command planted in it first.
    expect(seen).toMatchObject({ cwd: home, projectDir: dir, eventType: 'gate.open' });
  });

  it('runs the hook to the end after a short-lived process that appended the event exits', async () => {
    const dir = project();
    const marker = join(dir, 'work', 'after-exit');
    const slow = `setTimeout(() => require('node:fs').writeFileSync(process.argv[2], ''), 1000);`;
    const command = nodeCommand(dir, 'slow.cjs', slow, marker);
    const script = join(dir, 'short-lived.mjs');
    writeFileSync(
      script,
      [
        `import { appendEvent, startHooks } from ${JSON.stringify(pathToFileURL(coreBundle).href)};`,
        'const [projectDir, home, entry, command] = process.argv.slice(2);',
        'startHooks({ projectDir, home, entry, settings: { hooks: { say: command }, hook_timeout_s: 10 } });',
        "appendEvent(projectDir, { run: 'r1', by: 'agent', type: 'say', data: { text: 'Bye' } });",
        'process.exit(0);',
      ].join('\n'),
    );

    const result = spawnSync(process.execPath, [script, dir, studioHome(), bundle, command], {
      encoding: 'utf8',
    });

    expect(result).toMatchObject({ status: 0, stderr: '' });
    expect(existsSync(marker)).toBe(false);
    await waitFor(() => existsSync(marker));
    expect(warnings(dir)).toEqual([]);
  });

  it('appends exactly one warn event when a hook exits with an error', async () => {
    const dir = project();
    const fail = `process.stderr.write('channel not found'); process.exit(3);`;
    hooksOn(dir, { 'run.end': nodeCommand(dir, 'fail.mjs', fail) });

    appendEvent(dir, { run: 'r1', by: 'agent', type: 'run.end', data: {} });
    await waitFor(() => warnings(dir).length > 0);
    await pause(300);

    expect(warnings(dir)).toMatchObject([
      {
        run: 'r1',
        by: 'studio',
        data: {
          source: 'hook:run.end',
          message: 'the "run.end" hook exited with code 3: channel not found',
        },
      },
    ]);
  });

  it('kills a hook at the timeout and appends a timeout warning', async () => {
    const dir = project();
    const marker = join(dir, 'work', 'slow-done');
    const slow = `setTimeout(() => require('node:fs').writeFileSync(process.argv[2], ''), 3000);`;
    hooksOn(dir, { say: nodeCommand(dir, 'slow.cjs', slow, marker) }, 0.5);

    appendEvent(dir, { run: 'r1', by: 'agent', type: 'say', data: { text: 'Hi' } });
    await waitFor(() => warnings(dir).length > 0);

    expect(warnings(dir)).toMatchObject([
      {
        data: {
          source: 'hook:say',
          message: 'the "say" hook timed out after 0.5 s and was stopped',
        },
      },
    ]);
    // The killed command never gets to finish its work.
    await pause(3000);
    expect(existsSync(marker)).toBe(false);
  }, 10_000);

  it('returns from the append before a slow hook ends', async () => {
    const dir = project();
    const marker = join(dir, 'work', 'slow-done');
    const go = join(dir, 'work', 'slow-go');
    // The hook ends only after the test lets it go, so an append that waited for it would never
    // return, and the order is the same on any machine.
    const slow = `const fs = require('node:fs'); const wait = setInterval(() => { if (fs.existsSync(${JSON.stringify(go)})) { clearInterval(wait); fs.writeFileSync(process.argv[2], ''); } }, 20);`;
    hooksOn(dir, { say: nodeCommand(dir, 'slow.cjs', slow, marker) });

    appendEvent(dir, { run: 'r1', by: 'agent', type: 'say', data: { text: 'Hi' } });

    expect(existsSync(marker)).toBe(false);
    writeFileSync(go, '');
    await waitFor(() => existsSync(marker));
    expect(warnings(dir)).toEqual([]);
  });

  it('runs no hook for a warning that a hook failed', async () => {
    const dir = project();
    const out = join(dir, 'work', 'seen.txt');
    const record = `require('node:fs').appendFileSync(process.argv[2], JSON.parse(require('node:fs').readFileSync(0, 'utf8')).data.source + '\\n');`;
    hooksOn(dir, { '*': nodeCommand(dir, 'record.cjs', record, out) });

    appendEvent(dir, {
      run: 'r1',
      by: 'studio',
      type: 'warn',
      data: { source: 'hook:gate.open', message: 'the "gate.open" hook exited with code 1' },
    });
    appendEvent(dir, {
      run: 'r1',
      by: 'studio',
      type: 'warn',
      data: { source: 'checks', message: 'loudness check not run' },
    });
    await waitFor(() => existsSync(out));
    await pause(500);

    expect(readFileSync(out, 'utf8')).toBe('checks\n');
  });

  it('stops running hooks after the returned stop function is called', async () => {
    const dir = project();
    const out = join(dir, 'work', 'seen.txt');
    const record = `require('node:fs').appendFileSync(process.argv[2], 'ran\\n');`;
    const stop = startHooks({
      projectDir: dir,
      home: studioHome(),
      settings: { hooks: { say: nodeCommand(dir, 'record.cjs', record, out) }, hook_timeout_s: 10 },
      entry: bundle,
    });

    appendEvent(dir, { run: 'r1', by: 'agent', type: 'say', data: { text: 'One' } });
    await waitFor(() => existsSync(out));
    stop();
    appendEvent(dir, { run: 'r1', by: 'agent', type: 'say', data: { text: 'Two' } });
    await pause(500);

    expect(readFileSync(out, 'utf8')).toBe('ran\n');
  });
});
