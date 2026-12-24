/**
 * The options of a suite or test that spawns processes (the built CLI, ffmpeg, a server): 30 s
 * per test instead of the 5 s default, and 60 s on Windows. A test that only waits on its child
 * processes must not fail because a loaded machine or CI runner starts them slowly: on the slower
 * of GitHub's Windows runners, a test with over 20 CLI calls takes up to 35 s.
 */
export const SLOW = { timeout: process.platform === 'win32' ? 60_000 : 30_000 };
