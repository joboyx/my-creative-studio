import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HANDED_MS, LISTENERS_DIR, listeningTo, startListening } from '../../src/core/listeners.js';
import { processOwner } from '../../src/core/process-owner.js';
import { makeTempDir, removeTempDir } from '../temp-dir.js';

let project: string;
const HOUR = 60 * 60_000;

beforeEach(() => {
  project = makeTempDir('mycs-listeners-');
});
afterEach(() => {
  vi.useRealTimers();
  removeTempDir(project);
});

describe('who listens to a run', () => {
  it('is nobody before the first wait, and the run of a wait while it lasts', () => {
    expect(listeningTo(project, 'r1')).toEqual({ listening: false, handed: [] });

    const wait = startListening(project, 'r1', Date.now() + HOUR);

    expect(listeningTo(project, 'r1')).toEqual({ listening: true, handed: [] });
    expect(listeningTo(project, 'r2').listening).toBe(false);
    wait.end();
    expect(listeningTo(project, 'r1')).toEqual({ listening: false, handed: [] });
  });

  it('remembers for a while which notes a wait gave to its agent', () => {
    vi.useFakeTimers();
    startListening(project, 'r1', Date.now() + HOUR).end(['nt_1']);

    expect(listeningTo(project, 'r1')).toEqual({ listening: false, handed: ['nt_1'] });
    vi.advanceTimersByTime(HANDED_MS + 1);
    expect(listeningTo(project, 'r1').handed).toEqual([]);
  });

  it('does not count a wait that was killed, and removes its file at the next wait', () => {
    const dir = join(project, LISTENERS_DIR);
    mkdirSync(dir, { recursive: true });
    // No process has this id: it is over the highest one a system gives.
    const owner = { ...processOwner(), pid: 2 ** 30 };
    const dead = { run: 'r1', until: Date.now() + HOUR, owner, handed: [] };
    writeFileSync(join(dir, 'dead.json'), JSON.stringify(dead));

    expect(listeningTo(project, 'r1').listening).toBe(false);
    startListening(project, 'r1', Date.now() + HOUR);
    expect(readdirSync(dir)).not.toContain('dead.json');
  });
});
