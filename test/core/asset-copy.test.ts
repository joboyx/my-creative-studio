import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { join, sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssetRecord } from '../../src/core/schema/asset.js';
import { ToolFailure } from '../../src/core/tools/contract.js';
import { copyAssetFile } from '../../src/core/tools/assets.js';
import { makeTempDir, removeTempDir } from '../temp-dir.js';

/*
 * The copy of a delivery's input: a disk that fills up is a failure that says how much space the
 * copy needs and where it goes, and the copy asks for a copy-on-write clone first. A copy into a
 * folder named `full` fails as a full disk does.
 */
const copies: { to: string; mode: number | undefined }[] = [];
vi.mock('node:fs', async (original) => {
  const real = await original<typeof import('node:fs')>();
  return {
    ...real,
    copyFileSync: (from: fs.PathLike, to: fs.PathLike, mode?: number) => {
      copies.push({ to: String(to), mode });
      if (String(to).includes(`${sep}full${sep}`)) {
        throw Object.assign(
          new Error(`ENOSPC: no space left on device, copyfile '${String(to)}'`),
          {
            code: 'ENOSPC',
          },
        );
      }
      real.copyFileSync(from, to, mode);
    },
  };
});

let project: string;
let scratch: string;

beforeEach(() => {
  project = makeTempDir('mycs-copy-project-');
  scratch = makeTempDir('mycs-copy-scratch-');
  copies.length = 0;
});

afterEach(() => {
  removeTempDir(project);
  removeTempDir(scratch);
});

function recorded(bytes: string): { record: AssetRecord; hash: string } {
  fs.mkdirSync(join(project, 'assets', 'video'), { recursive: true });
  fs.writeFileSync(join(project, 'assets', 'video', 'as_take1.mp4'), bytes);
  const hash = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
  const record: AssetRecord = {
    v: 1,
    id: 'as_take1',
    path: 'assets/video/as_take1.mp4',
    type: 'video',
    hash,
    parents: [],
    made: { tool: 'test', deterministic: true },
    cost_usd: 0,
    rights: { source: null, licence: 'CC0-1.0', ai_made: false, people: [] },
  };
  return { record, hash };
}

describe('copyAssetFile', () => {
  it('asks for a copy-on-write clone, and never over a file that is there', () => {
    const { record, hash } = recorded('recorded bytes');

    const copy = copyAssetFile(project, record, hash, join(scratch, 'inputs'));

    expect(copy).toMatchObject({ ok: true });
    expect(copies).toHaveLength(1);
    expect(copies[0]!.mode).toBe(fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE);
  });

  it('fails with the space the copy needs and the TMPDIR fix when the disk is full', () => {
    const { record, hash } = recorded('x'.repeat(4096));

    const copy = () => copyAssetFile(project, record, hash, join(scratch, 'full', 'inputs'));

    expect(copy).toThrow(ToolFailure);
    expect(copy).toThrow(
      `No space left to copy as_take1 (4096 bytes) to ${join(scratch, 'full', 'inputs')}`,
    );
    try {
      copy();
    } catch (error) {
      expect((error as ToolFailure).hint).toContain('TMPDIR');
    }
  });
});
