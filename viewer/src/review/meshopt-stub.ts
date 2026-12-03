/**
 * Stands in for three.js's meshopt decoder in the page build (see `viewer/vite.config.ts`). The
 * real module compiles WebAssembly as soon as it loads, which the page's policy (`script-src
 * 'self'`, no `wasm-unsafe-eval`) refuses. Blender's glTF export never uses meshopt compression,
 * so the 3D view loses nothing it shows; a meshopt-compressed GLB from elsewhere fails to load
 * with a message instead of loosening the policy.
 */
export const MeshoptDecoder = {
  supported: false,
  ready: Promise.resolve(),
};
