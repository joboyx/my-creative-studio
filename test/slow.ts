/**
 * The options of a suite or test that spawns processes (the built CLI, ffmpeg, a server): 30 s
 * per test instead of the 5 s default. A test that only waits on its child processes must not
 * fail because a loaded machine or CI runner starts them slowly.
 */
export const SLOW = { timeout: 30_000 };
