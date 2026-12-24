import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { plainCall } from '../../src/cli/fast-args.js';
import { answerRead } from '../../src/cli/read-fast.js';
import { tempProject } from '../core/builders.js';
import { SLOW } from '../slow.js';

const dist = fileURLToPath(new URL('../../dist/', import.meta.url));
// A recorded clips run with versions, review notes and their answers.
const recorded = fileURLToPath(new URL('../../e2e/fixtures/clips-run/', import.meta.url));
const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function folder(): string {
  const { dir, cleanup } = tempProject();
  cleanups.push(cleanup);
  return dir;
}

function recordedProject(): string {
  const dir = folder();
  mkdirSync(join(dir, '.my-creative-studio'));
  for (const file of ['events.jsonl', 'assets.jsonl']) {
    copyFileSync(join(recorded, file), join(dir, '.my-creative-studio', file));
  }
  return dir;
}

const NOTE_LIST = {
  words: ['note', 'list'],
  flags: ['--json', '--open'],
  values: ['--deliverable'],
};

interface Expected {
  project?: string;
  run?: string;
  flags?: string[];
  deliverable?: string;
}

describe('the plain call reader', () => {
  it.each<[string[], Expected]>([
    [['note', 'list'], {}],
    [
      ['--project', 'p', 'note', 'list', '--open', '--json'],
      { project: 'p', flags: ['--open', '--json'] },
    ],
    [['note', 'list', '--deliverable=clip-1', '--run', 'r2'], { run: 'r2', deliverable: 'clip-1' }],
    [['note', 'list', '--deliverable', 'clip-1'], { deliverable: 'clip-1' }],
  ])('reads %j', (args, expected) => {
    const call = plainCall(args, NOTE_LIST);
    expect(call).not.toBeNull();
    expect(call?.project).toBe(expected.project);
    expect(call?.run).toBe(expected.run);
    expect([...(call?.flags ?? [])]).toEqual(expected.flags ?? []);
    expect(call?.values.get('--deliverable')).toBe(expected.deliverable);
  });

  it.each([
    [['note']],
    [['list', 'note']],
    [['note', '--json', 'list']],
    [['note', 'list', '--help']],
    [['note', 'list', 'extra']],
    [['note', 'list', '--deliverable']],
    [['note', 'list', '--deliverable=']],
    [['note', 'list', '--deliverable', '--json']],
    [['note', 'list', '-h']],
    [['note', 'add', 'list']],
  ])('leaves %j to the full CLI', (args) => {
    expect(plainCall(args, NOTE_LIST)).toBeNull();
  });

  it('answers a plain list call, and declines what the full CLI must report', () => {
    const dir = recordedProject();
    const out = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    try {
      expect(answerRead(['note', 'list', '--json', '--project', dir], 'b1')).toBe(true);
      expect(answerRead(['craft', 'list', '--kind', 'engine', '--project', dir], 'b1')).toBe(true);
      expect(out).toHaveBeenCalled();
      out.mockClear();
      expect(answerRead(['note', 'list', '--run', 'r9', '--project', dir], 'b1')).toBe(false);
      expect(answerRead(['note', 'list', '--project', folder()], 'b1')).toBe(false);
      expect(answerRead(['craft', 'list', '--kind', 'nope', '--project', dir], 'b1')).toBe(false);
      expect(answerRead(['learn', 'list', '--layer', 'nope', '--project', dir], 'b1')).toBe(false);
      expect(answerRead(['library', 'list', '--state', 'ended'], 'b1')).toBe(false);
      expect(answerRead(['workflow', 'list'], 'b1')).toBe(false);
      expect(out).not.toHaveBeenCalled();
    } finally {
      out.mockRestore();
    }
  });
});

describe('the read bundle', SLOW, () => {
  // The same call through dist/mycs.mjs (the fast path first) and straight to the full CLI.
  const both = (cwd: string, home: string, args: string[]) =>
    ['mycs.mjs', 'mycs-cli.mjs'].map((bundle) => {
      const result = spawnSync(process.execPath, [join(dist, bundle), ...args], {
        cwd,
        encoding: 'utf8',
        env: { ...process.env, MY_CREATIVE_STUDIO_HOME: home },
      });
      return { status: result.status, stdout: result.stdout, stderr: result.stderr };
    });

  // A folder with a recorded project, one with an empty log, and one with no project.
  const places = {
    recorded: recordedProject,
    empty: () => {
      const dir = folder();
      mkdirSync(join(dir, '.my-creative-studio'));
      writeFileSync(join(dir, '.my-creative-studio', 'events.jsonl'), '');
      return dir;
    },
    none: folder,
  };

  // One test per call: each starts two processes, which a loaded Windows runner does slowly.
  it.each<[keyof typeof places, string[]]>([
    ['recorded', ['--version']],
    ['recorded', ['-V']],
    ['recorded', ['note', 'list', '--json']],
    ['recorded', ['note', 'list']],
    ['recorded', ['note', 'list', '--open', '--json']],
    ['recorded', ['note', 'list', '--deliverable=clip-3', '--json']],
    ['recorded', ['note', 'list', '--run', 'r9', '--json']],
    ['none', ['note', 'list', '--json']],
    ['empty', ['note', 'list', '--json']],
    ['recorded', ['learn', 'list', '--json']],
    ['recorded', ['learn', 'list', '--layer', 'home']],
    ['recorded', ['learn', 'list', '--layer', 'nope']],
    ['none', ['learn', 'list']],
    ['recorded', ['craft', 'list', '--json']],
    ['recorded', ['craft', 'list', '--kind', 'engine']],
    ['recorded', ['craft', 'list', '--kind', 'nope']],
    ['recorded', ['library', 'list', '--json']],
    ['none', ['library', 'list']],
  ])('answers in a folder with project "%s" as the full CLI does: %j', (place, args) => {
    const [fast, full] = both(places[place](), folder(), args);
    expect(fast).toEqual(full);
  });

  it('answers for a project named with --project as the full CLI does', () => {
    const args = ['--project', recordedProject(), 'note', 'list', '--deliverable', 'clip-2'];
    const [fast, full] = both(folder(), folder(), args);
    expect(fast).toEqual(full);
  });
});
