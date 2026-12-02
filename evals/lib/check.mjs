#!/usr/bin/env node
/*
 * Checks the result of an eval run from what a user can see: the files in the project folder,
 * its records in `.my-creative-studio/`, and `mycs status --json`. It never reads the agent's
 * transcript.
 *
 *   node evals/lib/check.mjs <project-dir> --platforms reels,shorts --min-clips 3 [--captions]
 *
 * Prints one line per check (✓ or ✗) and exits 0 when every check passes, else 1.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const repo = fileURLToPath(new URL('../../', import.meta.url));

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    platforms: { type: 'string' },
    'min-clips': { type: 'string' },
    captions: { type: 'boolean', default: false },
  },
});
const [project] = positionals;
if (project === undefined || values.platforms === undefined || values['min-clips'] === undefined) {
  process.stderr.write(
    'usage: check.mjs <project-dir> --platforms <a,b> --min-clips <n> [--captions]\n',
  );
  process.exit(1);
}
const platforms = values.platforms.split(',').filter(Boolean);
const minClips = Number(values['min-clips']);

let failed = 0;

/*
 * Prints one check line; counts a failed one.
 */
function check(ok, text) {
  process.stdout.write(`${ok ? '✓' : '✗'} ${text}\n`);
  if (!ok) failed += 1;
  return ok;
}

/*
 * Ends the check: prints the count and exits 0 when every check passed, else 1.
 */
function finish() {
  process.stdout.write(failed === 0 ? 'PASS\n' : `FAIL: ${failed} check(s) failed\n`);
  process.exit(failed === 0 ? 0 : 1);
}

function readLines(file) {
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line));
}

function sha256(file) {
  return `sha256:${createHash('sha256').update(readFileSync(file)).digest('hex')}`;
}

function durationS(file) {
  const result = spawnSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file],
    { encoding: 'utf8' },
  );
  return result.status === 0 ? Number(result.stdout.trim()) : NaN;
}

const records = join(project, '.my-creative-studio');
if (
  !check(existsSync(join(records, 'events.jsonl')), `${project} is a studio project with events`)
) {
  finish();
}

// The run as `mycs status --json` shows it to the user.
const status = spawnSync(process.execPath, [join(repo, 'dist', 'mycs.mjs'), 'status', '--json'], {
  cwd: project,
  encoding: 'utf8',
});
if (!check(status.status === 0, `mycs status --json exits 0 ${status.stderr.trim()}`)) finish();
const summary = JSON.parse(status.stdout);
check(summary.run !== null, `a run exists (${summary.run})`);
check(summary.ended === true, 'the run ended (mycs end)');
check(summary.stopped === false, 'the run was not stopped');
check(
  summary.waiting.length === 0,
  `no gate waits (${summary.waiting.map((gate) => gate.gate).join(', ') || 'none'})`,
);
check(
  summary.delivery_blockers.length === 0,
  `nothing blocks delivery (${summary.delivery_blockers.map((b) => `${b.name} ${b.verdict}`).join(', ') || 'none'})`,
);

const events = readLines(join(records, 'events.jsonl')).filter(
  (event) => event.run === summary.run,
);
const assetRecords = existsSync(join(records, 'assets.jsonl'))
  ? new Map(readLines(join(records, 'assets.jsonl')).map((record) => [record.id, record]))
  : new Map();

// Gates: each gate that asked was answered by the user, and no answer came from the agent.
const asked = [];
for (const [index, event] of events.entries()) {
  if (event.type === 'gate.open') {
    const answer = events
      .slice(index + 1)
      .find((later) => later.type === 'gate.resolve' && later.data.gate === event.data.gate);
    asked.push(event.data.gate);
    check(
      answer?.by === 'user',
      `gate ${event.data.gate} was answered by the user (${answer === undefined ? 'no answer' : `${answer.data.answer} by ${answer.by}`})`,
    );
  }
  if (event.type === 'gate.resolve' && event.by === 'agent') {
    check(false, `gate ${event.data.gate} was answered by the agent`);
  }
}
check(asked.includes('final'), 'the final gate asked the user');

// The latest verdict of each check, by checked asset.
const latest = new Map();
for (const event of events) {
  if (event.type === 'check') latest.set(event.data.id, event.data);
}
const checksOf = (asset) => [...latest.values()].filter((data) => data.asset === asset);

// The asset and its video ancestors: the delivered file, the version, the cut.
function videoLine(asset) {
  const line = [];
  const seen = new Set();
  const queue = [asset];
  while (queue.length > 0) {
    const id = queue.shift();
    const record = assetRecords.get(id);
    if (record === undefined || seen.has(id)) continue;
    seen.add(id);
    if (record.type === 'video') line.push(record);
    queue.push(...record.parents);
  }
  return line;
}

const platformPresets = JSON.parse(readFileSync(join(repo, 'data', 'platforms.json'), 'utf8'));
const delivered = events.filter((event) => event.type === 'asset.add' && event.data.deliver);
const versions = new Set(
  events.filter((event) => event.type === 'version.add').map((event) => event.data.asset),
);

for (const platform of platforms) {
  const files = delivered.filter((event) => event.data.deliver.platform === platform);
  const clips = new Set(files.map((event) => event.data.deliver.deliverable));
  check(
    clips.size >= minClips,
    `${clips.size} clip(s) delivered to ${platform} (need ${minClips})`,
  );
}

for (const event of delivered) {
  const { platform, deliverable } = event.data.deliver;
  const name = `deliver/${platform}/${deliverable}.mp4`;
  const file = join(project, name);
  const record = assetRecords.get(event.data.asset);
  if (!check(existsSync(file), `${name} exists`)) continue;
  check(record !== undefined && sha256(file) === record.hash, `${name} is the recorded file`);

  const own = checksOf(event.data.asset);
  check(
    own.length > 0 && own.every((data) => data.verdict === 'pass'),
    `${name} passed its spec checks (${own.map((data) => `${data.name} ${data.verdict}`).join(', ')})`,
  );

  const line = videoLine(event.data.asset);
  const failedChecks = line.flatMap((asset) =>
    checksOf(asset.id)
      .filter((data) => data.verdict === 'fail')
      .map((data) => `${data.name} on ${asset.path}`),
  );
  check(
    failedChecks.length === 0,
    `${name} shipped no failed check (${failedChecks.join(', ') || 'none'})`,
  );

  if (values.captions) {
    const burned = line.find(
      (asset) => asset.made.tool === 'captions.burn' && versions.has(asset.id),
    );
    const visible = burned && checksOf(burned.id).find((data) => data.name === 'captions_visible');
    check(
      visible?.verdict === 'pass',
      `${name} has burned captions (${burned === undefined ? 'no captions.burn version' : `${burned.path}, captions_visible ${visible?.verdict ?? 'missing'}`})`,
    );
  }

  const cap = platformPresets.platforms[platform]?.duration_max_s;
  const seconds = durationS(file);
  check(
    cap !== undefined && seconds > 0 && seconds <= cap,
    `${name} lasts ${seconds.toFixed(1)} s (${platform} limit ${cap} s)`,
  );
}

finish();
