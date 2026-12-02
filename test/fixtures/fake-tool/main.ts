// The CLI entry of the test bundle: the fake tool registers first, then the real CLI runs.
import './register.js';
import '../../../src/cli/main.js';
