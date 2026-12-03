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
  platform: 'Reels',
  platforms: ['reels'],
  length: '20 to 40 s each',
  rights: 'The lecture is public domain.',
  workflow: 'clips',
  questions: [{ text: 'Burn captions into the clips?', options: ['yes', 'no'], answer: 'yes' }],
};
mycs('doc', 'put', 'brief', 'brief', '--file', work('brief.json', brief));
mycs('gate', 'open', 'brief', '--title', 'Is the brief right?');

mycs('stage', 'W1');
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
      id: 'clip-1',
      title: 'Sea monsters',
      in_s: 2,
      out_s: 8,
      hook: 'Why are there dragons here?',
      why: 'The strongest opening line',
    },
    {
      id: 'clip-2',
      title: 'The flat earth',
      in_s: 12,
      out_s: 19,
      hook: 'Nobody drew it flat',
      why: 'A myth most viewers believe',
    },
    {
      id: 'clip-3',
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
const card = [
  '| Clip | Caption style |',
  '| --- | --- |',
  '| clip-1 | two lines, centre |',
  '| clip-2 | one line, lower third |',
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
// The agent changes one plan row after the user approved the plan: the page marks it.
const recut = {
  rows: plan.rows.map((row) => (row.id === 'clip-2' ? { ...row, in_s: 13, out_s: 18.5 } : row)),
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
const cut = (...args) => mycs('run', 'video.cut', '--source', source, ...args).asset_id;
/*
 * Two takes here and one in review round 2 (clip-2 v2, left a draft): the bootstrap budget leaves
 * no room for more. Each plan row id is also the slot of its takes and the name of its
 * deliverable, as in the clips workflow. The board's rejected take is clip-2 v1, which round 2
 * replaces; clip-3 of the plan is never cut, so the promise shows it missing.
 */
const c1a = cut('--in', '2', '--out', '8', '--slot', 'clip-1');
const c2 = cut('--in', '13', '--out', '18.5', '--slot', 'clip-2');
// One contact sheet is enough for the details pane; a second one only grows the bootstrap.
mycs('run', 'frames.contact', '--source', c1a, '--count', '3');
mycs('asset', 'status', c1a, 'pick', '--slot', 'clip-1');
mycs('asset', 'status', c2, 'pick', '--slot', 'clip-2');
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
// Review round 1: the final gate asks about clip-2 v1, and the user pins two notes to it.
mycs('gate', 'open', 'final', '--title', 'Ship the clips?');
const note = (...args) => mycs('note', 'add', ...args, '--asset', c2, '--by', 'user').note;
const late = note('Start on "nobody", not before it', '--at', '0', '--to', '0.6');
const safe = note(
  'The caption runs past the safe zone',
  '--at',
  '2.5',
  '--region',
  '0.1,0.7,0.8,0.2',
);
mycs('gate', 'resolve', 'final', 'notes', '--note', '2 pinned notes', '--by', 'user');
// Round 2: the agent recuts clip-2 as v2, rejects v1 and answers each note with v2.
const c2b = cut('--in', '13.4', '--out', '18.5', '--slot', 'clip-2');
mycs('asset', 'status', c2, 'reject', '--slot', 'clip-2');
mycs('version', 'add', 'clip-2', '--asset', c2b);
const record = (name, kind, verdict, text) =>
  mycs(
    'check',
    'record',
    '--asset',
    c2b,
    '--kind',
    kind,
    '--name',
    name,
    '--verdict',
    verdict,
    '--note',
    text,
  );
record('captions', 'looked', 'pass', 'Lines sit inside the safe zone');
record('reviewer', 'reviewed', 'not_run', 'No reviewer is set up');
mycs('note', 'reply', late, 'v2 starts on "nobody", 0.4 s later', '--addressed-in', '2');
mycs('note', 'reply', safe, 'Captions moved up into the safe zone', '--addressed-in', '2');
// The detail names one item per line (split at `;`), as an agent writes it for the user.
mycs(
  'gate',
  'open',
  'final',
  '--title',
  'Ship the clips?',
  '--detail',
  'clip-1 v1, delivered to reels; clip-2 v2, both notes addressed; ' +
    'No reviewer for clip-2: it ships only with accept-not-run',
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
