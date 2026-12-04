import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type KnownEvent, readAssets, readEvents } from '../src/core/index.js';
import { FAKE_TOOL_BUNDLE, cliRunner } from './cli/bundle.js';
import { SLOW } from './slow.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

/*
 * scene3d.build, scene3d.render and scene3d.still through the CLI, with a fake Blender
 * (test/fixtures/fake-blender/blender.mjs, through MYCS_BLENDER) that writes what the shipped
 * Blender scripts write: the .blend, a real cube GLB, the scene facts, and PNG frames of a test
 * pattern. The GLB reading, the frame encode and every check are the real ones. The test bundle
 * starts the fake with Node (test/fixtures/fake-tool/fake-blender.ts), so it runs on Windows too.
 */

const FAKE_BLENDER = fileURLToPath(new URL('fixtures/fake-blender/blender.mjs', import.meta.url));

let project: string;
let home: string;
let env: NodeJS.ProcessEnv;

beforeEach(() => {
  project = makeTempDir('mycs-scene3d-');
  home = makeTempDir('mycs-scene3d-home-');
  env = { MYCS_BLENDER: FAKE_BLENDER, MYCS_FAKE_BLENDER_LOG: join(project, 'blender.log') };
});

afterEach(() => {
  removeTempDir(project);
  removeTempDir(home);
});

const cli = cliRunner({
  project: () => project,
  home: () => home,
  env: () => env,
  bundle: FAKE_TOOL_BUNDLE,
});

function start(): void {
  cli.ok('init');
  cli.ok('run', 'start', '--title', 'Product turntable', '--size', 'quick');
}

/**
 * Writes a scene script at work/scene3d/product/scene.py and returns its project path.
 */
function script(body = 'import bpy\nbpy.ops.mesh.primitive_cube_add()\n'): string {
  mkdirSync(join(project, 'work', 'scene3d', 'product'), { recursive: true });
  writeFileSync(join(project, 'work', 'scene3d', 'product', 'scene.py'), body);
  return 'work/scene3d/product/scene.py';
}

function error(stderr: string): { error: string; hint: string } {
  return JSON.parse(stderr.trim().split('\n').at(-1)!) as { error: string; hint: string };
}

function blenderCalls(): string[][] {
  return readFileSync(join(project, 'blender.log'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as string[])
    .filter((args) => args[0] !== '--version');
}

function verdicts(contract: Record<string, unknown> | undefined): Record<string, string> {
  const checks = (contract?.['checks'] ?? []) as { name: string; verdict: string }[];
  return Object.fromEntries(checks.map((check) => [check.name, check.verdict]));
}

function build(): string {
  const result = cli.json('run', 'scene3d.build', '--script', script());
  expect(result.status, result.stderr).toBe(0);
  return result.json?.['asset_id'] as string;
}

describe('scene3d.build', SLOW, () => {
  it('runs the script in a headless factory Blender, keeps the .blend in work/ and records the GLB', () => {
    start();
    const result = cli.json('run', 'scene3d.build', '--script', script());

    expect(result.status, result.stderr).toBe(0);
    expect(verdicts(result.json)).toEqual({ glb: 'pass', polygons: 'pass', textures: 'pass' });
    const [call = []] = blenderCalls();
    // Eevee on Metal on macOS; elsewhere Blender keeps its own GPU backend.
    const gpu = process.platform === 'darwin' ? ['--gpu-backend', 'metal'] : [];
    const at = call.indexOf('--python') + 1;
    expect(call.slice(0, at)).toEqual([
      '--background',
      ...gpu,
      '--factory-startup',
      '--python-exit-code',
      '1',
      '--python',
    ]);
    expect(call[at]).toMatch(/python[/\\]blender[/\\]build\.py$/);
    expect(call.slice(at + 1, at + 3)).toEqual(['--', '--script']);
    expect(existsSync(join(project, 'work', 'scene3d', 'product', 'scene.blend'))).toBe(true);
    const [asset] = readAssets(project);
    expect(asset).toMatchObject({
      type: 'model3d',
      path: expect.stringMatching(/^assets\/scene3d\.build\/as_\w+\.glb$/),
      made: {
        tool: 'scene3d.build',
        settings: {
          script: 'work/scene3d/product/scene.py',
          blend: 'work/scene3d/product/scene.blend',
          blend_hash: expect.stringMatching(/^sha256:[0-9a-f]{64}$/),
          blender: '4.2.3 LTS',
        },
      },
    });
    const checks = (readEvents(project) as KnownEvent[]).filter((e) => e.type === 'check');
    expect(checks.find((e) => e.data.name === 'polygons')?.data).toMatchObject({
      value: 12,
      threshold: 500000,
    });
  });

  it('fails the polygons check over --max-triangles and the textures check on a missing image', () => {
    start();
    const heavy = script(
      '# fake-facts: {"triangles": 2000, "missing_images": ["Label (//label.png)"]}\nimport bpy\n',
    );
    const result = cli.json('run', 'scene3d.build', '--script', heavy, '--max-triangles', '1000');

    expect(result.status, result.stderr).toBe(0);
    expect(verdicts(result.json)).toEqual({ glb: 'pass', polygons: 'fail', textures: 'fail' });
    const checks = (readEvents(project) as KnownEvent[]).filter((e) => e.type === 'check');
    expect(checks.find((e) => e.data.name === 'textures')?.data).toMatchObject({
      value: 1,
      evidence: 'missing: Label (//label.png)',
    });
  });

  it('reports the error of a script that raises, and records nothing', () => {
    start();
    const result = cli.json('run', 'scene3d.build', '--script', script('raise ValueError()\n'));

    expect(result.status).toBe(1);
    expect(error(result.stderr).error).toBe(
      'the scene script work/scene3d/product/scene.py failed (Blender exit 1): ValueError: the scene script raised',
    );
    expect(readAssets(project)).toEqual([]);
  });

  it('refuses a script outside work/', () => {
    start();
    writeFileSync(join(project, 'scene.py'), 'import bpy\n');
    const result = cli.json('run', 'scene3d.build', '--script', 'scene.py');

    expect(result.status).toBe(1);
    expect(error(result.stderr).error).toBe('--script scene.py is not a file inside work/');
  });

  it('names the install step when Blender is not on the machine, and installs nothing', () => {
    start();
    env['MYCS_BLENDER'] = join(project, 'no-blender');
    const result = cli.json('run', 'scene3d.build', '--script', script());

    expect(result.status).toBe(1);
    expect(error(result.stderr)).toMatchObject({
      error: 'the 3D tools need Blender, and it is not on this machine',
      hint: expect.stringMatching(/^ask the user to install it: /),
    });
  });

  it('refuses a Blender older than 3.6', () => {
    start();
    env['MYCS_FAKE_BLENDER_VERSION'] = '2.93.1';
    const result = cli.json('run', 'scene3d.build', '--script', script());

    expect(result.status).toBe(1);
    expect(error(result.stderr).error).toBe(
      'Blender 2.93.1 is too old; the 3D tools need 3.6 or later',
    );
  });
});

describe('scene3d.render', SLOW, () => {
  it('renders a turntable, encodes the frames and checks count, size and black', () => {
    start();
    const scene = build();
    const result = cli.json(
      ...['run', 'scene3d.render', '--scene', scene, '--frames', '12', '--fps', '6'],
      ...['--width', '320', '--height', '240'],
    );

    expect(result.status, result.stderr).toBe(0);
    expect(verdicts(result.json)).toEqual({ frames: 'pass', size: 'pass', black_frames: 'pass' });
    const render = blenderCalls()[1] ?? [];
    expect(render[render.indexOf('--python') + 1]).toMatch(/python[/\\]blender[/\\]render\.py$/);
    const after = render.slice(render.indexOf('--') + 1);
    expect(after).toEqual(
      expect.arrayContaining(['--mode', 'turntable', '--frames', '12', '--engine', 'eevee']),
    );
    expect(after[after.indexOf('--blend') + 1]).toBe(
      join(project, 'work', 'scene3d', 'product', 'scene.blend'),
    );
    const video = readAssets(project).find((a) => a.made.tool === 'scene3d.render');
    expect(video).toMatchObject({
      type: 'video',
      parents: [scene],
      made: {
        settings: {
          mode: 'turntable',
          width: 320,
          height: 240,
          fps: 6,
          frames: 12,
          engine: 'BLENDER_EEVEE_NEXT',
          device: 'Eevee METAL: Test GPU',
          encoder: 'libx264',
        },
      },
    });
    const checks = (readEvents(project) as KnownEvent[]).filter((e) => e.type === 'check');
    expect(checks.find((e) => e.data.name === 'frames')?.data).toMatchObject({
      value: 12,
      evidence: '12 frames in the video at 6 fps (2 s); 12 asked',
    });
  });

  it('fails black_frames on a black render', () => {
    start();
    const scene = build();
    env['MYCS_FAKE_BLENDER_BLACK'] = '1';
    const result = cli.json(
      ...['run', 'scene3d.render', '--scene', scene, '--frames', '12', '--fps', '6'],
      ...['--width', '320', '--height', '240'],
    );

    expect(result.status, result.stderr).toBe(0);
    expect(verdicts(result.json)).toMatchObject({ frames: 'pass', black_frames: 'fail' });
  });

  it('refuses a scene whose .blend changed since the build, and an odd frame size', () => {
    start();
    const scene = build();
    writeFileSync(join(project, 'work', 'scene3d', 'product', 'scene.blend'), 'edited');
    const changed = cli.json('run', 'scene3d.render', '--scene', scene);
    expect(changed.status).toBe(1);
    expect(error(changed.stderr)).toMatchObject({
      error: `the scene file work/scene3d/product/scene.blend of ${scene} is missing or changed since that build`,
      hint: 'run mycs run scene3d.build --script work/scene3d/product/scene.py again and render the new asset',
    });

    const odd = cli.json('run', 'scene3d.render', '--scene', build(), '--width', '321');
    expect(odd.status).toBe(1);
    expect(error(odd.stderr).error).toBe('--width 321 is not an even whole number from 16 to 4096');
  });

  it('refuses an asset that scene3d.build did not make', () => {
    start();
    writeFileSync(join(project, 'sources', 'cube.glb'), 'not a scene');
    const added = cli.ok(
      ...['asset', 'add', 'sources/cube.glb', '--licence', 'generated'],
      ...['--source', 'made for the test'],
    );
    const result = cli.json('run', 'scene3d.render', '--scene', added['asset_id'] as string);

    expect(result.status).toBe(1);
    expect(error(result.stderr).error).toBe(
      `--scene ${String(added['asset_id'])} was not made by scene3d.build`,
    );
  });
});

describe('scene3d.still', SLOW, () => {
  it('renders one PNG and checks its size and that it is not black', () => {
    start();
    const scene = build();
    const result = cli.json(
      ...['run', 'scene3d.still', '--scene', scene, '--width', '320', '--height', '240'],
    );

    expect(result.status, result.stderr).toBe(0);
    expect(verdicts(result.json)).toEqual({ size: 'pass', black: 'pass' });
    expect(readAssets(project).find((a) => a.made.tool === 'scene3d.still')).toMatchObject({
      type: 'image',
      path: expect.stringMatching(/^assets\/scene3d\.render\/as_\w+\.png$/),
    });
  });
});
