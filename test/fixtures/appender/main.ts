// A process that appends events to one project log, for the tests of parallel appenders
// (test/core/log-order.test.ts). Arguments: the project folder, the number of events, a name, and
// how many milliseconds this process's clock runs behind (0 by default), as the clocks of two
// processes can differ. It waits until the start file exists, so every process appends at once.
//
// With the name `count`-prefixed, it instead adds 1 to the number in the file `counter` under
// the log lock, the number of events times: two holders of the lock at once lose an update.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { appendEvent } from '../../../src/core/log.js';
import { withLogLock } from '../../../src/core/log-lock.js';

const [projectDir = '', countText = '0', name = 'appender', behindText = '0'] =
  process.argv.slice(2);
const behind = Number(behindText);
if (behind !== 0) {
  const RealDate = Date;
  const now = () => RealDate.now() - behind;
  globalThis.Date = class extends RealDate {
    constructor(...args: [] | [string | number | Date]) {
      if (args.length === 0) super(now());
      else super(args[0]);
    }

    static override now(): number {
      return now();
    }
  } as DateConstructor;
}

const start = join(projectDir, 'start');
const cell = new Int32Array(new SharedArrayBuffer(4));
while (!existsSync(start)) Atomics.wait(cell, 0, 0, 2);

const counter = join(projectDir, 'counter');
for (let index = 0; index < Number(countText); index += 1) {
  if (name.startsWith('count')) {
    withLogLock(projectDir, () => {
      const value = existsSync(counter) ? Number(readFileSync(counter, 'utf8')) : 0;
      writeFileSync(counter, String(value + 1));
    });
  } else {
    appendEvent(projectDir, {
      run: 'r1',
      by: 'agent',
      type: 'run.pause',
      data: { reason: `${name} ${index}` },
    });
  }
}
