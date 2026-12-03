/*
 * Records the clips run that the page tests replay: it drives the built CLI (dist/mycs.mjs) in a
 * temp studio home and project, as an agent and a user would, and copies the two logs to
 * e2e/fixtures/clips-run/. The media files are not kept: the tests make small stand-ins with
 * ffmpeg at the paths the asset records name. Run it again (`node e2e/fixtures/record.mjs`, after
 * `npm run build`) when the run format changes.
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const out = fileURLToPath(new URL('clips-run/', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'mycs-record-'));
const home = join(scratch, 'home');
const project = join(scratch, 'project');
mkdirSync(home);
mkdirSync(project);

function mycs(...args) {
  const result = spawnSync(process.execPath, [join(repo, 'dist/mycs.mjs'), ...args], {
    cwd: project,
    env: { ...process.env, MY_CREATIVE_STUDIO_HOME: home },
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    throw new Error(
      `mycs ${args.join(' ')} exited ${result.status}: ${result.stdout}${result.stderr}`,
    );
  }
  return result.stdout.trim() === '' ? {} : JSON.parse(result.stdout);
}

function work(name, body) {
  writeFileSync(
    join(project, 'work', name),
    typeof body === 'string' ? body : JSON.stringify(body),
  );
  return `work/${name}`;
}

mycs('setup', '--yes', '--json');
// Setup writes no budget (a budget is the user's call): the user sets a standing $10 budget.
const settings = join(home, 'settings.json');
const starter = JSON.parse(readFileSync(settings, 'utf8'));
writeFileSync(settings, `${JSON.stringify({ ...starter, budget_usd: 10 }, null, 2)}\n`);
mycs('init');
// A made-up public-domain lecture: a test pattern with a tone.
const ffmpeg = spawnSync('ffmpeg', [
  ...['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=30'],
  ...['-f', 'lavfi', '-i', 'sine=frequency=440:duration=30'],
  ...['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest'],
  join(project, 'sources/lecture.mp4'),
]);
if (ffmpeg.status !== 0) throw new Error(`ffmpeg failed: ${ffmpeg.stderr}`);

mycs('run', 'start', '--title', 'Lecture clips', '--size', 'standard', '--workflow', 'clips');
mycs('stage', 'W0');
mycs('say', 'Brief drafted from your request.', '--why', 'You asked for three short clips');
const brief = {
  goal: 'Three vertical clips from a public lecture on the history of maps.',
  audience: 'People who like history',
  platform: 'Reels',
  length: '20 to 40 s each',
  rights: 'The lecture is public domain.',
  workflow: 'clips',
  questions: [
    { text: 'Burn captions into the clips?', options: ['yes', 'no'], answer: 'yes' },
    { text: 'Add a title card at the start?' },
  ],
};
mycs('doc', 'put', 'brief', 'brief', '--file', work('brief.json', brief));
mycs('gate', 'open', 'brief', '--title', 'Is the brief right?');

mycs('stage', 'W1');
mycs('say', 'Two angles for the clips.');
const concepts = {
  concepts: [
    { id: 'myths', title: 'Map myths', pitch: 'Three things people get wrong about old maps.' },
    { id: 'makers', title: 'The map makers', pitch: 'The people behind three famous maps.' },
  ],
};
mycs('doc', 'put', 'concepts', 'concepts', '--file', work('concepts.json', concepts));
mycs(
  'gate',
  'open',
  'concept-and-budget',
  '--title',
  'Pick a concept',
  '--options',
  'myths,makers',
);
mycs('gate', 'resolve', 'concept-and-budget', 'myths', '--by', 'user');

mycs('stage', 'W2');
const plan = {
  rows: [
    {
      id: 'c1',
      title: 'Sea monsters',
      in_s: 2,
      out_s: 8,
      hook: 'Why are there dragons here?',
      why: 'The strongest opening line',
    },
    {
      id: 'c2',
      title: 'The flat earth',
      in_s: 12,
      out_s: 19,
      hook: 'Nobody drew it flat',
      why: 'A myth most viewers believe',
    },
    {
      id: 'c3',
      title: 'Blank spaces',
      in_s: 20,
      out_s: 26,
      hook: 'What the empty parts mean',
      why: 'Ends on a question',
    },
  ],
};
mycs(
  'doc',
  'put',
  'storyboard',
  'plan',
  '--file',
  work('plan.json', plan),
  '--title',
  'Clips plan',
);
mycs('say', 'Captions follow the house style.');
const card = [
  '| Clip | Caption style |',
  '| --- | --- |',
  '| c1 | two lines, centre |',
  '| c2 | one line, lower third |',
  '',
  '<script>alert("not run")</script>',
  '',
].join('\n');
mycs(
  'doc',
  'put',
  'card',
  'captions',
  '--file',
  work('captions.md', card),
  '--title',
  'Caption notes',
);
const timeline =
  '<!doctype html><html><head><meta charset="utf-8"><title>Timeline</title></head>' +
  '<body><p id="o"></p><script>document.getElementById("o").textContent = "origin: " + window.origin;</script></body></html>';
mycs(
  'doc',
  'put',
  'html',
  'timeline',
  '--file',
  work('timeline.html', timeline),
  '--title',
  'Timeline',
);
mycs('gate', 'open', 'storyboard', '--title', 'Approve the clips plan?');
mycs('gate', 'resolve', 'storyboard', 'approve', '--by', 'user');
mycs('pause', '--by', 'user', '--reason', 'Back after lunch');
mycs('resume', '--by', 'user');

mycs('stage', 'W3');
const source = mycs(
  'asset',
  'add',
  'sources/lecture.mp4',
  '--licence',
  'public-domain',
  '--source',
  'test pattern',
).asset_id;
mycs('say', 'Cutting the takes from the plan.');
// The agent changes one plan row after the user approved the plan: the page marks it.
const recut = {
  rows: plan.rows.map((row) => (row.id === 'c2' ? { ...row, in_s: 13, out_s: 18.5 } : row)),
};
mycs(
  'doc',
  'put',
  'storyboard',
  'plan',
  '--file',
  work('plan-2.json', recut),
  '--title',
  'Clips plan',
);
mycs('say', 'c2 now starts at 13 s', '--why', 'The first second was silence');
const cut = (...args) => mycs('run', 'video.cut', '--source', source, ...args).asset_id;
const c1a = cut('--in', '2', '--out', '8', '--slot', 'c1');
const c1b = cut('--in', '2.5', '--out', '8.5', '--crop-x', '0.4', '--slot', 'c1');
const c2 = cut('--in', '13', '--out', '18.5', '--slot', 'c2');
cut('--in', '20', '--out', '26', '--slot', 'c3');
// One contact sheet is enough for the details pane; a second one only grows the bootstrap.
mycs('run', 'frames.contact', '--source', c1a, '--count', '3');
mycs(
  'check',
  'record',
  '--asset',
  c1b,
  '--kind',
  'looked',
  '--name',
  'framing',
  '--verdict',
  'fail',
  '--note',
  'The head is cut at the top',
);
mycs('asset', 'status', c1a, 'pick', '--slot', 'c1');
mycs('asset', 'status', c1b, 'reject', '--slot', 'c1');
mycs('asset', 'status', c2, 'pick', '--slot', 'c2');
// The versions come from Production and Post; the final gate waits in Review rounds.
const v1 = mycs('version', 'add', 'clip-1', '--asset', c1a);

mycs('stage', 'W4');
mycs('version', 'add', 'clip-2', '--asset', c2);
mycs('gate', 'open', 'version', '--title', 'Both clips have a version');

mycs('stage', 'W5');
mycs(
  'check',
  'record',
  '--asset',
  c1a,
  '--kind',
  'reviewed',
  '--name',
  'reviewer',
  '--verdict',
  'pass',
  '--value',
  '8',
  '--note',
  'The hook lands in the first two seconds',
);
/*
 * A delivered file for the delivery table. Delivery needs the user's pass at the final gate and
 * refuses while any check blocks, so the user passes a first final round and clip-1 ships before
 * clip-2 gets its checks; the final gate then asks again for clip-2.
 */
mycs('gate', 'open', 'final', '--title', 'Ship clip-1 now?');
mycs('gate', 'resolve', 'final', 'approve', '--by', 'user');
mycs(
  'run',
  'deliver.platform',
  '--source',
  v1.asset_id ?? c1a,
  '--platform',
  'reels',
  '--deliverable',
  'clip-1',
);
mycs(
  'check',
  'record',
  '--asset',
  c2,
  '--kind',
  'reviewed',
  '--name',
  'reviewer',
  '--verdict',
  'not_run',
  '--note',
  'No reviewer is set up',
);
mycs(
  'check',
  'record',
  '--asset',
  c2,
  '--kind',
  'looked',
  '--name',
  'captions',
  '--verdict',
  'fail',
  '--note',
  'A caption line runs past the safe zone',
);
mycs('say', 'clip-1 is delivered; clip-2 waits on its checks.');
// The detail names one item per line (split at `;`), as an agent writes it for the user.
mycs(
  'gate',
  'open',
  'final',
  '--title',
  'Ship the clips?',
  '--detail',
  'clip-1 v1 (6.0 s), delivered to reels; clip-2 v1 (5.5 s), the caption check failed; ' +
    'No reviewer is set up for clip-2: it ships only when you answer accept-not-run',
);

mkdirSync(out, { recursive: true });
for (const file of ['events.jsonl', 'assets.jsonl']) {
  copyFileSync(join(project, '.my-creative-studio', file), join(out, file));
}
// A log must not name the machine it was recorded on.
for (const file of ['events.jsonl', 'assets.jsonl']) {
  if (readFileSync(join(out, file), 'utf8').includes(scratch)) {
    throw new Error(`${file} names the temp folder ${scratch}`);
  }
}
rmSync(scratch, { recursive: true, force: true });
process.stdout.write(`recorded ${out}\n`);
