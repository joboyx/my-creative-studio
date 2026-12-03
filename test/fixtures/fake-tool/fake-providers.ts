import { copyFileSync } from 'node:fs';
import { PROVIDERS } from '../../../src/core/schema/models.js';
import { TOOL_RUNS } from '../../../src/tools/index.js';
import { paidRun } from '../../../src/tools/paid/generate.js';
import { PAID_TIMING, PROVIDER_URLS, STORAGE_URLS } from '../../../src/tools/paid/http.js';
import { UPLOAD_URLS } from '../../../src/tools/upload/adapter.js';

/**
 * The environment variable that names the face track JSON the fake face helper returns. Unset,
 * the fake helper fails, as a machine without uv does.
 */
export const FAKE_FACE_ENV = 'MYCS_FAKE_FACE';

/*
 * In the test bundle, every provider API points at the fake server of the test
 * (`MYCS_TEST_PROVIDER_URL`, one path prefix per provider), or at a closed local port when the
 * test starts none, so the test bundle can never reach a real paid provider. Status polls hardly
 * wait; a test sets shorter job and download limits through the environment.
 */
const base = process.env['MYCS_TEST_PROVIDER_URL'] ?? 'http://127.0.0.1:9';
for (const provider of PROVIDERS) PROVIDER_URLS[provider] = `${base}/${provider}`;
STORAGE_URLS.fal = `${base}/fal-storage`;
// The upload add-on posts to the same fake server, never to a real platform.
UPLOAD_URLS.youtube = `${base}/youtube`;
PAID_TIMING.pollMs = 10;
PAID_TIMING.maxPollMs = 40;
PAID_TIMING.jobTimeoutMs = Number(process.env['MYCS_TEST_JOB_TIMEOUT_MS'] ?? 10_000);
PAID_TIMING.downloadMs = Number(process.env['MYCS_TEST_DOWNLOAD_MS'] ?? 10_000);

/*
 * The talking-head tools run the real checks around a fake face helper: it starts no uv and
 * copies the face track named by MYCS_FAKE_FACE.
 */
const face = {
  face: async ({ out }: { video: string; out: string }) => {
    const fixture = process.env[FAKE_FACE_ENV];
    if (fixture === undefined) throw new Error(`${FAKE_FACE_ENV} is not set`);
    copyFileSync(fixture, out);
  },
};
TOOL_RUNS['avatar.generate'] = paidRun('avatar.generate', face);
TOOL_RUNS['video.lipsync'] = paidRun('video.lipsync', face);
