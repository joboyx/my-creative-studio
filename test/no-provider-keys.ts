import { PROVIDER_KEY_ENV } from '../src/core/provider-keys.js';

/*
 * The tests never see the provider keys of the machine that runs them: every CLI the tests start
 * inherits this environment, so a test cannot reach a real paid provider. A test that needs a key
 * sets a made-up one for its own CLI run.
 */
for (const name of Object.values(PROVIDER_KEY_ENV)) delete process.env[name];
