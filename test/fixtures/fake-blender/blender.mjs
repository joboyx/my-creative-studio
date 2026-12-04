#!/usr/bin/env node
/**
 * A stand-in for the Blender binary in tests (`MYCS_BLENDER` points at it). It answers
 * `--version`, and for the shipped scripts it writes what they write, without bpy:
 *
 * - build.py: a .blend (the script's bytes, so a changed script changes its hash), the test cube
 *   as the GLB, and the scene facts. A line `# fake-facts: {...}` in the scene script overrides
 *   facts (`triangles` also changes the GLB, and `texture: true` embeds an image in it); a script
 *   with `raise` fails as Blender does, with a
 *   traceback and exit 1.
 * - render.py: PNG frames of a test pattern with ffmpeg (black when `MYCS_FAKE_BLENDER_BLACK` is
 *   set), and the render facts.
 *
 * Every call is appended to the file `MYCS_FAKE_BLENDER_LOG` names, when set.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { cubeGlb } from './cube-glb.mjs';

const argv = process.argv.slice(2);
if (process.env.MYCS_FAKE_BLENDER_LOG) {
  appendFileSync(process.env.MYCS_FAKE_BLENDER_LOG, `${JSON.stringify(argv)}\n`);
}
if (argv[0] === '--version') {
  process.stdout.write(
    `Blender ${process.env.MYCS_FAKE_BLENDER_VERSION ?? '4.2.3'} LTS\n\tbuild date: 2024-10-21\n`,
  );
  process.exit(0);
}

const script = argv[argv.indexOf('--python') + 1] ?? '';
const rest = argv.slice(argv.indexOf('--') + 1);
const arg = (name, fallback) => {
  const at = rest.indexOf(`--${name}`);
  return at === -1 ? fallback : rest[at + 1];
};

if (basename(script) === 'build.py') {
  const source = readFileSync(arg('script'), 'utf8');
  if (/\braise\b/.test(source)) {
    process.stderr.write(
      `Traceback (most recent call last):\n  File "${arg('script')}", line 3, in <module>\nValueError: the scene script raised\n`,
    );
    process.exit(1);
  }
  const override = /# fake-facts: (\{.*\})/.exec(source)?.[1];
  const facts = {
    blender: '4.2.3 LTS',
    objects: 5,
    meshes: 1,
    triangles: 12,
    materials: 1,
    lights: 3,
    cameras: 1,
    active_camera: 'Camera',
    size_m: [1, 1, 1],
    missing_images: [],
    frame_range: [1, 120],
    ...(override === undefined ? {} : JSON.parse(override)),
  };
  writeFileSync(arg('blend'), `BLENDER-fake\n${source}`);
  writeFileSync(arg('glb'), cubeGlb({ triangles: facts.triangles, image: facts.texture === true }));
  writeFileSync(arg('facts'), JSON.stringify(facts));
  process.exit(0);
}

if (basename(script) === 'render.py') {
  const mode = arg('mode');
  const count = mode === 'still' ? 1 : Number(arg('frames', '0')) || 24;
  const size = `${arg('width')}x${arg('height')}`;
  const dir = arg('frames-dir');
  mkdirSync(dir, { recursive: true });
  const source = process.env.MYCS_FAKE_BLENDER_BLACK
    ? `color=c=black:s=${size}:r=1`
    : `testsrc2=s=${size}:r=1`;
  execFileSync('ffmpeg', [
    ...['-v', 'error', '-f', 'lavfi', '-i', source, '-frames:v', String(count)],
    join(dir, 'frame_%04d.png'),
  ]);
  writeFileSync(
    arg('facts'),
    JSON.stringify({
      blender: '4.2.3 LTS',
      engine: arg('engine') === 'cycles' ? 'CYCLES' : 'BLENDER_EEVEE_NEXT',
      device: arg('engine') === 'cycles' ? 'Cycles METAL GPU: Test GPU' : 'Eevee METAL: Test GPU',
      frames: count,
      camera: 'Camera',
      added_camera: false,
    }),
  );
  process.exit(0);
}

process.stderr.write(`fake blender: no fake for ${script}\n`);
process.exit(2);
