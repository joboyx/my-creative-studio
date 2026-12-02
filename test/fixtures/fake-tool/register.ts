import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ToolFailure, type ToolRun } from '../../../src/core/tools/contract.js';
import { TOOL_RUNS } from '../../../src/tools/index.js';

/*
 * The fake tool `test.fake` (registry entry: test.fake.json). It writes `<label>:<source bytes>`
 * as text and reports the `size` check only, so the runtime must record `spelling` as not_run.
 * With --fail it throws before it writes a file. With --bad-check it reports a verdict that is
 * not valid, as a tool with a bug would.
 */
const fake: ToolRun = async ({ values, assets, outDir }) => {
  if (values['fail'] === true)
    throw new ToolFailure('the fake tool failed', 'run it without --fail');
  const source = assets['source'];
  if (source === undefined) throw new Error('the source input is required');
  const bytes = readFileSync(source.file).length;
  const file = join(outDir, 'out.txt');
  writeFileSync(file, `${String(values['label'])}:${bytes}`);
  const verdict = (values['bad_check'] === true ? 'maybe' : 'pass') as 'pass';
  return { file, checks: [{ name: 'size', verdict, metric: 'bytes', value: bytes }] };
};

TOOL_RUNS['test.fake'] = fake;
