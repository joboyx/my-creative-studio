import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { initProject } from '../../src/core/index.js';
import { tempProject } from './builders.js';

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

describe('initProject', () => {
  it('creates the project folders', () => {
    const { dir, cleanup } = tempProject();
    cleanups.push(cleanup);

    initProject(dir);

    expect(readdirSync(dir).sort()).toEqual([
      '.my-creative-studio',
      'assets',
      'deliver',
      'renders',
      'sources',
      'work',
    ]);
    for (const name of readdirSync(dir)) expect(statSync(join(dir, name)).isDirectory()).toBe(true);
  });

  it('runs again without touching existing files', () => {
    const { dir, cleanup } = tempProject();
    cleanups.push(cleanup);
    initProject(dir);
    writeFileSync(join(dir, 'sources', 'interview.mp4'), 'source bytes');
    writeFileSync(join(dir, '.my-creative-studio', 'events.jsonl'), '{"line":1}\n');

    initProject(dir);

    expect(readFileSync(join(dir, 'sources', 'interview.mp4'), 'utf8')).toBe('source bytes');
    expect(readFileSync(join(dir, '.my-creative-studio', 'events.jsonl'), 'utf8')).toBe(
      '{"line":1}\n',
    );
  });
});
