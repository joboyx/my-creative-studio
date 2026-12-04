/**
 * Writes a small valid GLB 2.0 file: one cube with one coloured PBR material (see cube-glb.mjs).
 */
export function cubeGlb(options?: {
  color?: number[];
  triangles?: number;
  image?: boolean;
}): Buffer;
