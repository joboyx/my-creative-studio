import { PROVIDERS } from '../../../src/core/schema/models.js';
import { PAID_TIMING, PROVIDER_URLS } from '../../../src/tools/paid/http.js';

/*
 * In the test bundle, every provider API points at the fake server of the test
 * (`MYCS_TEST_PROVIDER_URL`, one path prefix per provider), or at a closed local port when the
 * test starts none, so the test bundle can never reach a real paid provider. Status polls do not
 * wait.
 */
const base = process.env['MYCS_TEST_PROVIDER_URL'] ?? 'http://127.0.0.1:9';
for (const provider of PROVIDERS) PROVIDER_URLS[provider] = `${base}/${provider}`;
PAID_TIMING.pollMs = 10;
PAID_TIMING.jobTimeoutMs = Number(process.env['MYCS_TEST_JOB_TIMEOUT_MS'] ?? 10_000);
