// The CLI entry of the test bundle: the fake tools register first, then the real CLI runs.
import './register.js';
import './fake-providers.js';
import './fake-transcribe.js';
import './fake-vision.js';
import './fake-audio.js';
import './fake-image.js';
import './slow-tool.js';
import './fake-machine.js';
import './fake-blender.js';
import '../../../src/cli/main.js';
