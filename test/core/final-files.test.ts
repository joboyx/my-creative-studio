import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appendAsset, fold } from '../../src/core/index.js';
import type { KnownEvent } from '../../src/core/schema/event.js';
import { checkFinalFiles } from '../../src/core/tools/assets.js';
import { makeTempDir, removeTempDir } from '../temp-dir.js';
import { ev } from './builders.js';

/*
 * The files of a run at the final gate: a ProRes intermediate that `mycs end` removed counts by
 * the preview the user sees. Any other file that is gone or changed does not.
 */

const FILE = 'assets/video.edit/as_1.mov';
const PREVIEW = 'assets/video.edit/as_1.preview.mp4';
const sha = (text: string) => `sha256:${createHash('sha256').update(text).digest('hex')}`;

let project: string;

beforeEach(() => {
  project = makeTempDir('mycs-final-files-');
  mkdirSync(join(project, '.my-creative-studio'), { recursive: true });
  mkdirSync(join(project, 'assets', 'video.edit'), { recursive: true });
  writeFileSync(join(project, FILE), 'prores');
  writeFileSync(join(project, PREVIEW), 'light');
  appendAsset(project, {
    ...{ v: 1, id: 'as_1', path: FILE, type: 'video', hash: sha('prores'), parents: [] },
    made: { tool: 'video.cut', settings: { preview: PREVIEW }, deterministic: true },
    cost_usd: 0,
    rights: { source: null, licence: 'CC0-1.0', ai_made: false, people: [] },
  });
});
afterEach(() => removeTempDir(project));

const added = ev('asset.add', {
  ...{ asset: 'as_1', hash: sha('prores'), preview_hash: sha('light') },
});
const end = ev('run.end', {});
const check = (...events: KnownEvent[]) => checkFinalFiles(project, fold(events));
const remove = (path: string) => rmSync(join(project, path));

describe('the final gate of a job that ended before', () => {
  it('accepts the intermediate that the end removed, by its preview', () => {
    remove(FILE);
    expect(check(added, end)).toBeNull();
  });

  it.each([
    ['no end has removed it', () => remove(FILE), [added]],
    ['it was made after the end', () => remove(FILE), [end, added]],
    [
      'its preview is gone too',
      () => {
        remove(FILE);
        remove(PREVIEW);
      },
      [added, end],
    ],
    [
      'its preview is another file',
      () => {
        remove(FILE);
        writeFileSync(join(project, PREVIEW), 'swapped');
      },
      [added, end],
    ],
    [
      'other bytes are in its place',
      () => writeFileSync(join(project, FILE), 'swapped'),
      [added, end],
    ],
  ] as [string, () => void, KnownEvent[]][])('refuses the file when %s', (_why, change, events) => {
    change();
    expect(check(...events)).toMatchObject({ ok: false, code: 'asset_changed' });
  });
});
