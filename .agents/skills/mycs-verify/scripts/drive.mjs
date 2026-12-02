import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const USAGE = `Drive the built mycs CLI in a scratch studio home and project, and keep the evidence.

Usage: node .agents/skills/mycs-verify/scripts/drive.mjs <command>

  up [--name <label>]       make <tmp>/mycs-verify/<label>-<time>/ with home/, project/ and
                            evidence/, run mycs init in project/; prints {dir,home,project,evidence}
  doctor <dir>              is this scratch worth driving: ours, built, fresh; exit 1 when not
  run <dir> -- <args...>    run mycs <args> in project/ with the scratch home; prints its stdout and
                            stderr, exits with its exit code, and appends it to evidence/transcript.jsonl
  capture <dir>             copy the project event log to evidence/events.jsonl and print it
  down <dir>                remove home/ and project/; evidence/ stays

<tmp> is the system temp folder (TMPDIR on macOS and Linux, TEMP on Windows).
It never reads or writes your real studio home.`;

const MARKER = '.mycs-verify';
const repo = fileURLToPath(new URL('../../../../', import.meta.url));
const [command, ...rest] = process.argv.slice(2);

switch (command) {
  case 'up':
    up(optionValue(rest, '--name') ?? 'run');
    break;
  case 'doctor':
    doctor(scratch(rest[0]));
    break;
  case 'run':
    if (rest[1] !== '--')
      fail('run needs -- before the mycs arguments', 'drive.mjs run <dir> -- status --json');
    run(scratch(rest[0]), rest.slice(2));
    break;
  case 'capture':
    capture(scratch(rest[0]));
    break;
  case 'down':
    down(scratch(rest[0]));
    break;
  default:
    process.stdout.write(`${USAGE}\n`);
    process.exitCode = command === undefined || command === '--help' ? 0 : 2;
}

function up(label) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '');
  const dir = join(tmpdir(), 'mycs-verify', `${label}-${stamp}`);
  for (const sub of ['home', 'project', 'evidence']) mkdirSync(join(dir, sub), { recursive: true });
  writeFileSync(join(dir, MARKER), `${process.pid}\n`);
  // A user runs mycs setup once: it writes the starter home settings (preset and budget). It
  // exits 1 when a tool such as ffmpeg is missing, which only the clip tools need.
  const setup = mycs(dir, ['setup', '--yes', '--json']);
  if (!existsSync(join(dir, 'home', 'settings.json'))) {
    fail(
      `mycs setup wrote no settings (exit ${setup.status})`,
      setup.stderr.trim() || 'npm run build',
    );
  }
  const init = mycs(dir, ['init']);
  if (init.status !== 0) fail(`mycs init failed (exit ${init.status})`, init.stderr.trim());
  print({ dir, ...paths(dir) });
}

function doctor(dir) {
  const bundle = join(repo, 'dist', 'mycs.mjs');
  const built = existsSync(bundle);
  const newest = Math.max(...['src', 'viewer/src'].map((sub) => newestMtime(join(repo, sub))));
  const checks = {
    ours: existsSync(join(dir, MARKER)),
    built,
    fresh: built && statSync(bundle).mtimeMs >= newest,
    project: existsSync(join(dir, 'project', '.my-creative-studio')),
  };
  const fixes = {
    ours: 'drive only a folder made by drive.mjs up',
    built: 'npm run build',
    fresh: 'npm run build (the source is newer than dist/mycs.mjs)',
    project: 'drive.mjs down this folder, then drive.mjs up again',
  };
  const failed = Object.keys(checks).filter((key) => !checks[key]);
  print({ ok: failed.length === 0, checks, fix: failed.map((key) => fixes[key]) });
  process.exitCode = failed.length === 0 ? 0 : 1;
}

function run(dir, args) {
  const result = mycs(dir, args);
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exitCode = result.status ?? 1;
}

function capture(dir) {
  const log = join(dir, 'project', '.my-creative-studio', 'events.jsonl');
  if (!existsSync(log))
    fail(`no event log at ${log}`, 'start a run first: drive.mjs run <dir> -- run start …');
  const copy = join(dir, 'evidence', 'events.jsonl');
  copyFileSync(log, copy);
  print({ events: copy });
}

function down(dir) {
  const removed = ['home', 'project'].map((sub) => join(dir, sub));
  for (const path of removed)
    rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  print({ removed, evidence: join(dir, 'evidence') });
}

/*
 * Runs the CLI the way a user does: in the project folder, through the bin/mycs launcher. On
 * Windows the .cmd launcher needs a shell, so the bundle runs under this Node instead.
 */
function mycs(dir, args) {
  const { home, project, evidence } = paths(dir);
  const [file, fileArgs] =
    process.platform === 'win32'
      ? [process.execPath, [join(repo, 'dist', 'mycs.mjs'), ...args]]
      : [join(repo, 'bin', 'mycs'), args];
  const result = spawnSync(file, fileArgs, {
    cwd: project,
    encoding: 'utf8',
    env: { ...process.env, MY_CREATIVE_STUDIO_HOME: home },
    timeout: 120_000,
  });
  const entry = {
    at: new Date().toISOString(),
    command: ['mycs', ...args],
    exit: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  };
  appendFileSync(join(evidence, 'transcript.jsonl'), `${JSON.stringify(entry)}\n`);
  return result;
}

function scratch(dir) {
  if (dir === undefined) fail('no scratch folder given', 'pass the dir that drive.mjs up printed');
  const full = resolve(dir);
  if (!existsSync(join(full, MARKER))) {
    fail(`${full} was not made by drive.mjs up`, 'run drive.mjs up and use the dir it prints');
  }
  return full;
}

function paths(dir) {
  return {
    home: join(dir, 'home'),
    project: join(dir, 'project'),
    evidence: join(dir, 'evidence'),
  };
}

function newestMtime(dir) {
  if (!existsSync(dir)) return 0;
  return Math.max(
    0,
    ...readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => statSync(join(entry.parentPath, entry.name)).mtimeMs),
  );
}

function optionValue(args, name) {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
}

function print(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

function fail(error, hint) {
  process.stderr.write(`${JSON.stringify({ error, hint })}\n`);
  process.exit(1);
}
