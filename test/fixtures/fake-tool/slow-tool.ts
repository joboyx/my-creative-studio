import { copyFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ToolRun } from '../../../src/core/tools/contract.js';
import { TOOL_RUNS } from '../../../src/tools/index.js';

/*
 * The fake tool `test.slow` (registry entry: test.slow.json), for a gate that opens while a tool
 * runs. With --release it writes `<release>.started` and waits until the file `<release>` exists
 * in the project, so a test can act between the start and the end of the run. It copies its source
 * and, with --deliverable, asks the runtime to deliver it to `deliver/reels/`.
 */
const slow: ToolRun = async ({ projectDir, values, assets, outDir }) => {
  const source = assets['source'];
  if (source === undefined) throw new Error('the source input is required');
  const release = values['release'];
  if (typeof release === 'string') {
    const gate = join(projectDir, release);
    writeFileSync(`${gate}.started`, '');
    const deadline = Date.now() + 20_000;
    while (!existsSync(gate)) {
      if (Date.now() > deadline) throw new Error(`${release} did not appear in 20 s`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  const file = join(outDir, 'out.txt');
  copyFileSync(source.file, file);
  const deliverable = values['deliverable'];
  return typeof deliverable === 'string'
    ? { file, checks: [], deliver: { platform: 'reels', deliverable } }
    : { file, checks: [] };
};

TOOL_RUNS['test.slow'] = slow;
