// A process that appends events to one project log, for the test of parallel appenders
// (test/core/log-order.test.ts). Arguments: the project folder, the number of events, a name.
// It waits until the start file exists, so every process appends at the same time.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { appendEvent } from '../../../src/core/log.js';

const [projectDir = '', countText = '0', name = 'appender'] = process.argv.slice(2);
const start = join(projectDir, 'start');
const cell = new Int32Array(new SharedArrayBuffer(4));
while (!existsSync(start)) Atomics.wait(cell, 0, 0, 2);

for (let index = 0; index < Number(countText); index += 1) {
  appendEvent(projectDir, {
    run: 'r1',
    by: 'agent',
    type: 'run.pause',
    data: { reason: `${name} ${index}` },
  });
}
