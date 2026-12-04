import { defineConfig } from '@playwright/test';

/*
 * End-to-end tests of the studio page, in Chromium at a phone size and a desktop size.
 */
export default defineConfig({
  testDir: 'e2e',
  // Tests the video encoders once for the run; the fixtures share the cache (see the file).
  globalSetup: './e2e/global-setup.ts',
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? 'github' : 'list',
  /*
   * One worker on the macOS CI runner. Its fixtures run the real tools (ffmpeg encodes, Remotion
   * renders) on a shared virtual machine; a runner that reported enough cores for two workers ran
   * the suite in 18 minutes instead of 7, and the audio, image and motion fixtures timed out in
   * setup. Elsewhere Playwright picks the count (half the cores).
   */
  workers: process.env.CI === 'true' && process.platform === 'darwin' ? 1 : undefined,
  projects: [
    {
      name: 'phone',
      use: {
        browserName: 'chromium',
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      },
    },
    {
      name: 'desktop',
      use: { browserName: 'chromium', viewport: { width: 1440, height: 900 } },
    },
  ],
});
