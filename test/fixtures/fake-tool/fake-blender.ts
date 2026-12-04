import { useBlenderLaunch } from '../../../src/core/doctor/blender.js';

/*
 * In the test bundle, a Blender path that is a Node script (the fake Blender,
 * test/fixtures/fake-blender/blender.mjs) starts with the running Node, so the 3D tool tests run
 * the same on every platform: Windows starts only real programs without a shell, and the CLI
 * starts Blender with none. Any other path starts as the CLI users run starts it.
 */
useBlenderLaunch((path, args) =>
  path.endsWith('.mjs')
    ? { command: process.execPath, args: [path, ...args] }
    : { command: path, args: [...args] },
);
