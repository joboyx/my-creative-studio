import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { AssetRecord } from '../../core/schema/asset.js';
import { ownWorkRights } from '../../core/tools/assets.js';
import type { ToolCheckResult, ToolRun } from '../../core/tools/contract.js';
import { ToolFailure } from '../../core/tools/contract.js';
import { numberValue } from '../inputs.js';
import { notRun } from '../measure.js';
import { fileHash, requireBlender, runBlender, workFile } from './blender.js';
import { type GlbFacts, readGlb } from './glb.js';

/**
 * The scene facts that `python/blender/build.py` writes after the scene script ran.
 */
export const sceneFacts = z.object({
  blender: z.string(),
  objects: z.number(),
  meshes: z.number(),
  triangles: z.number(),
  materials: z.number(),
  lights: z.number(),
  cameras: z.number(),
  active_camera: z.string().nullable(),
  size_m: z.array(z.number()),
  missing_images: z.array(z.string()),
  frame_range: z.array(z.number()),
});

/**
 * The scene facts of a build, as `scene3d.build` records them.
 */
export type SceneFacts = z.infer<typeof sceneFacts>;

const SCRIPT_HINT =
  'write the scene script under work/, such as work/scene3d/product/scene.py, then pass --script work/scene3d/product/scene.py';

/**
 * The `glb` check: the export is a GLB 2.0 file the page and other tools can load.
 */
export function glbCheck(glb: GlbFacts | Error): ToolCheckResult {
  if (glb instanceof Error) {
    return {
      name: 'glb',
      verdict: 'fail',
      evidence: `the export is not a valid GLB: ${glb.message}`,
    };
  }
  return {
    name: 'glb',
    metric: 'bytes',
    value: glb.bytes,
    verdict: 'pass',
    evidence: `GLB 2.0: ${glb.meshes} meshes, ${glb.materials} materials, ${glb.images} images`,
  };
}

/**
 * The `polygons` check: the triangles the GLB draws are at most `max`, so the model stays light
 * enough for a web page or a game engine.
 */
export function polygonsCheck(glb: GlbFacts | Error, max: number): ToolCheckResult {
  if (glb instanceof Error) return notRun('polygons', 'the GLB does not read');
  return {
    name: 'polygons',
    metric: 'triangles',
    value: glb.triangles,
    threshold: max,
    verdict: glb.triangles > 0 && glb.triangles <= max ? 'pass' : 'fail',
    evidence:
      glb.triangles === 0
        ? 'the GLB draws no triangles: the scene has no visible mesh'
        : `${glb.triangles} triangles; the limit is ${max} (--max-triangles)`,
  };
}

/**
 * The `textures` check: every image the scene uses was found (Blender exports a missing one as
 * a blank or drops it), and the GLB points at no file outside itself.
 */
export function texturesCheck(facts: SceneFacts, glb: GlbFacts | Error): ToolCheckResult {
  const external = glb instanceof Error ? [] : glb.external_images;
  const missing = [...facts.missing_images, ...external.map((uri) => `${uri} (outside the GLB)`)];
  return {
    name: 'textures',
    metric: 'missing',
    value: missing.length,
    threshold: 0,
    verdict: missing.length === 0 ? 'pass' : 'fail',
    evidence:
      missing.length === 0
        ? `every image found (${glb instanceof Error ? 0 : glb.images} in the GLB)`
        : `missing: ${missing.join(', ')}`,
  };
}

/**
 * The rights of a built GLB: the run's own work, made from its scene script, when the GLB reads
 * and holds no image. An image in it is a texture the script loaded from a file (the craft note
 * shows `bpy.data.images.load`), which the run has no licence for, so the runtime's default
 * (licence `unknown`) applies then, as it does to a GLB that does not read.
 */
export function buildRights(
  scriptPath: string,
  glb: GlbFacts | Error,
): { rights?: AssetRecord['rights'] } {
  return glb instanceof Error || glb.images > 0 ? {} : { rights: ownWorkRights(scriptPath) };
}

/**
 * `scene3d.build`: runs a Blender Python scene script that the agent wrote (inside `work/`) in a
 * headless Blender from an empty scene, saves the scene next to the script as a .blend (for
 * `scene3d.render`) and exports a binary glTF with modifiers applied, which is the asset. Checks
 * the GLB (it reads), its triangle count against `--max-triangles`, and missing textures. The
 * GLB is the run's own work, made from the script, when it holds no image (`buildRights`).
 */
export const scene3dBuild: ToolRun = async (input) => {
  const script = workFile(
    input.projectDir,
    String(input.values['script']),
    '--script',
    SCRIPT_HINT,
  );
  if (!script.file.endsWith('.py')) {
    throw new ToolFailure(`--script ${script.path} is not a .py file`, SCRIPT_HINT);
  }
  const max = numberValue(input, 'max_triangles');
  const blender = requireBlender();
  const blend = script.file.replace(/\.py$/, '.blend');
  const out = join(input.outDir, 'scene.glb');
  const factsFile = join(input.outDir, 'facts.json');
  await runBlender(
    blender,
    'build',
    ['--script', script.file, '--blend', blend, '--glb', out, '--facts', factsFile],
    `the scene script ${script.path}`,
    'fix the error in the script (the traceback is on stderr above), then run the command again',
  );
  const facts = sceneFacts.parse(JSON.parse(readFileSync(factsFile, 'utf8')));
  let glb: GlbFacts | Error;
  try {
    glb = readGlb(out);
  } catch (error) {
    glb = error as Error;
  }
  const images = glb instanceof Error ? 0 : glb.images;
  return {
    file: out,
    checks: [glbCheck(glb), polygonsCheck(glb, max), texturesCheck(facts, glb)],
    ...buildRights(script.path, glb),
    ...(images === 0
      ? {}
      : {
          notices: [
            `The GLB holds ${images} ${images === 1 ? 'image' : 'images'} (textures the scene script put in the scene), and the run cannot tell where an image came from: the model's licence is unknown, so a rights log of a delivery made from it fails. To ship it, build the look from colours and material settings in the script, with no image texture.`,
          ],
        }),
    settings: {
      script: script.path,
      script_hash: fileHash(script.file),
      blend: script.path.replace(/\.py$/, '.blend'),
      blend_hash: fileHash(blend),
      blender: facts.blender,
      scene: facts,
    },
  };
};
