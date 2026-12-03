import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  blenderCandidates,
  blenderCheck,
  locateBlender,
  parseBlenderVersion,
} from '../../src/core/doctor/blender.js';
import { readGlb } from '../../src/tools/scene3d/glb.js';
import { cubeGlb } from '../fixtures/fake-blender/cube-glb.mjs';
import { makeTempDir, removeTempDir } from '../temp-dir.js';

describe('finding Blender', () => {
  it('tries MYCS_BLENDER alone when it is set, else PATH and the install folders of the platform', () => {
    expect(
      blenderCandidates('darwin', { MYCS_BLENDER: '/opt/b/blender' }, '/home/example'),
    ).toEqual(['/opt/b/blender']);
    expect(blenderCandidates('darwin', {}, '/Users/example')).toEqual([
      'blender',
      '/Applications/Blender.app/Contents/MacOS/Blender',
      '/Users/example/Applications/Blender.app/Contents/MacOS/Blender',
    ]);
    expect(blenderCandidates('linux', {}, '/home/example')).toEqual([
      'blender',
      '/snap/bin/blender',
      '/opt/blender/blender',
      '/home/example/blender/blender',
    ]);
  });

  it('takes the first candidate that prints a version, and marks one older than 3.6', () => {
    const answers: Record<string, string> = {
      '/Applications/Blender.app/Contents/MacOS/Blender': 'Blender 3.4.1\n',
    };
    const run = (command: string) =>
      answers[command] === undefined
        ? { code: null, stdout: '' }
        : { code: 0, stdout: answers[command] };

    expect(locateBlender(run, 'darwin', {}, '/Users/example')).toEqual({
      path: '/Applications/Blender.app/Contents/MacOS/Blender',
      version: '3.4.1',
      supported: false,
    });
    expect(locateBlender(run, 'linux', {}, '/home/example')).toBeUndefined();
    expect(parseBlenderVersion('Blender 4.2.3 LTS\n\tbuild date: 2024-10-21')).toBe('4.2.3');
  });

  it('is an optional doctor check: ok with the version and the GPU, warn with the install step', () => {
    const found = { path: 'blender', version: '4.2.3', supported: true };
    expect(blenderCheck(found, 'macos', 'darwin')).toEqual({
      id: 'blender',
      label: 'Blender',
      status: 'ok',
      found: '4.2.3 (on PATH); renders on the GPU: Eevee on Metal',
      need: '3.6 or later, for scene3d.build and scene3d.render (optional)',
      fix: null,
    });
    expect(blenderCheck(found, 'debian', 'linux').found).toBe(
      "4.2.3 (on PATH); renders on the GPU: Eevee on Blender's GPU backend (OpenGL or Vulkan)",
    );
    expect(blenderCheck(undefined, 'macos', 'darwin')).toMatchObject({
      status: 'warn',
      found: 'not found',
      fix: expect.stringMatching(/^brew install --cask blender/),
    });
    expect(blenderCheck(undefined, 'debian', 'linux').fix).toMatch(
      /^sudo snap install blender --classic/,
    );
  });
});

describe('readGlb', () => {
  let dir: string;
  beforeEach(() => {
    dir = makeTempDir('mycs-glb-');
  });
  afterEach(() => removeTempDir(dir));

  it('counts the triangles each node draws, and lists images outside the file', () => {
    const file = join(dir, 'cube.glb');
    writeFileSync(file, cubeGlb());

    expect(readGlb(file)).toMatchObject({
      triangles: 12,
      meshes: 1,
      materials: 1,
      images: 0,
      external_images: [],
    });
  });

  it('says what is wrong with a file that is not GLB 2.0', () => {
    const file = join(dir, 'bad.glb');
    writeFileSync(file, 'not a model at all, just text');
    expect(() => readGlb(file)).toThrow('not a GLB file');

    const cut = cubeGlb().subarray(0, 100);
    writeFileSync(file, cut);
    expect(() => readGlb(file)).toThrow(/^the header says \d+ bytes; the file has 100$/);
  });
});
