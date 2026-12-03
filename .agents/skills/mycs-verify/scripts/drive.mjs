import { spawn, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const USAGE = `Drive the built mycs CLI in a scratch studio home and project, and keep the evidence.

Usage: node .agents/skills/mycs-verify/scripts/drive.mjs <command>

  up [--name <label>]       make <tmp>/mycs-verify/<label>-<time>/ with home/, project/ and
                            evidence/, run mycs setup --yes in home/ and set the scratch user's
                            budget_usd to 10 there, run mycs init in project/; prints
                            {dir,home,project,evidence}
  doctor <dir>              is this scratch worth driving: ours, built, fresh; exit 1 when not
  run <dir> -- <args...>    run mycs <args> in project/ with the scratch home; prints its stdout and
                            stderr, exits with its exit code, and appends it to evidence/transcript.jsonl
  capture <dir>             copy the project event log to evidence/events.jsonl and print it
  serve <dir>               start mycs serve in project/ in the background; prints {url,pid}
  http <dir> <METHOD> <path> [--json <body>] [--origin <o>] [--host <h>] [--type <t>]
       [--range <r>]        send one request to the served page (JSON POSTs get the served Origin
                            unless --origin is given); prints {status,headers,body}, appends it to
                            evidence/http.jsonl
  stream <dir> [--for <s>] [--last <id>]
                            read /api/stream for <s> seconds (default 3) into evidence/stream.jsonl
                            ({receivedAt,event,id,data} per message); prints the count
  serve-stop <dir>          stop the server this scratch started (SIGINT); prints whether
                            serve.json is gone
  down <dir>                stop its server, remove home/ and project/; evidence/ stays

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
  case 'serve':
    await serve(scratch(rest[0]));
    break;
  case 'http':
    await http(scratch(rest[0]), rest[1], rest[2], rest.slice(3));
    break;
  case 'stream':
    await stream(scratch(rest[0]), Number(optionValue(rest, '--for') ?? 3), rest);
    break;
  case 'serve-stop':
    await serveStop(scratch(rest[0]));
    break;
  case 'down':
    await serveStop(scratch(rest[0]), true);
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
  // A user runs mycs setup once: it writes the starter home settings (preset, no budget). It
  // exits 1 when a tool such as ffmpeg is missing, which only the clip tools need.
  const setup = mycs(dir, ['setup', '--yes', '--json']);
  const settings = join(dir, 'home', 'settings.json');
  if (!existsSync(settings)) {
    fail(
      `mycs setup wrote no settings (exit ${setup.status})`,
      setup.stderr.trim() || 'npm run build',
    );
  }
  // Then the scratch user sets a standing $10 budget in the file, as a user may, so a run starts
  // without --budget. Setup itself never writes a budget: that is the user's call.
  const starter = JSON.parse(readFileSync(settings, 'utf8'));
  writeFileSync(settings, `${JSON.stringify({ ...starter, budget_usd: 10 }, null, 2)}\n`);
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

/*
 * Starts `mycs serve` the way a user does (bin/mycs in the project folder, scratch home), in the
 * background, with its output in evidence/serve.out, and waits up to 10 s for its {"url"} line.
 */
async function serve(dir) {
  const { home, project, evidence } = paths(dir);
  const out = openSync(join(evidence, 'serve.out'), 'a');
  const [file, fileArgs] =
    process.platform === 'win32'
      ? [process.execPath, [join(repo, 'dist', 'mycs.mjs'), 'serve']]
      : [join(repo, 'bin', 'mycs'), ['serve']];
  const child = spawn(file, fileArgs, {
    cwd: project,
    env: { ...process.env, MY_CREATIVE_STUDIO_HOME: home },
    detached: true,
    stdio: ['ignore', out, out],
  });
  child.unref();
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const record = serveRecord(dir);
    if (record !== undefined) {
      print({ url: record.url, pid: record.pid });
      return;
    }
    await new Promise((done) => setTimeout(done, 100));
  }
  fail('mycs serve printed no URL in 10 s', `read ${join(evidence, 'serve.out')}`);
}

function serveRecord(dir) {
  const file = join(dir, 'project', '.my-creative-studio', 'serve.json');
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined;
}

function servedUrl(dir) {
  const record = serveRecord(dir);
  if (record === undefined) fail('no server is running for this scratch', 'drive.mjs serve <dir>');
  return record.url;
}

/*
 * One request with full control of the headers, as the page or another web page sends it.
 */
async function http(dir, method, path, args) {
  const url = servedUrl(dir);
  const body = optionValue(args, '--json');
  const headers = {};
  if (body !== undefined)
    headers['Content-Type'] = optionValue(args, '--type') ?? 'application/json';
  if (method === 'POST') headers.Origin = optionValue(args, '--origin') ?? url;
  if (optionValue(args, '--host') !== undefined) headers.Host = optionValue(args, '--host');
  if (optionValue(args, '--range') !== undefined) headers.Range = optionValue(args, '--range');
  const result = await new Promise((done, failed) => {
    const req = request(new URL(path, url), { method, headers }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => (text += chunk));
      res.on('end', () => done({ status: res.statusCode, headers: res.headers, body: text }));
    });
    req.on('error', failed);
    req.end(body);
  });
  const entry = { at: new Date().toISOString(), method, path, request: headers, body, ...result };
  appendFileSync(join(dir, 'evidence', 'http.jsonl'), `${JSON.stringify(entry)}\n`);
  print(result);
}

/*
 * Reads the event stream for a while, the way the page's EventSource does, and keeps each message
 * with the time it arrived, so a proof can compare it with the event's `at`.
 */
async function stream(dir, seconds, args) {
  const url = servedUrl(dir);
  const last = optionValue(args, '--last');
  const file = join(dir, 'evidence', 'stream.jsonl');
  let count = 0;
  await new Promise((done) => {
    const req = request(
      new URL('/api/stream', url),
      { headers: last === undefined ? {} : { 'Last-Event-ID': last } },
      (res) => {
        let buffer = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          buffer += chunk;
          const blocks = buffer.split('\n\n');
          buffer = blocks.pop() ?? '';
          for (const block of blocks) {
            const message = { receivedAt: new Date().toISOString() };
            for (const line of block.split('\n')) {
              const at = line.indexOf(': ');
              if (at > 0) message[line.slice(0, at)] = line.slice(at + 2);
            }
            appendFileSync(file, `${JSON.stringify(message)}\n`);
            count += 1;
          }
        });
      },
    );
    req.on('error', done);
    req.end();
    setTimeout(() => {
      req.destroy();
      done();
    }, seconds * 1000);
  });
  print({ messages: count, stream: file });
}

/*
 * Stops the server that serve started for this scratch (SIGINT, as Ctrl+C does) and waits for it
 * to remove serve.json.
 */
async function serveStop(dir, quiet = false) {
  const record = serveRecord(dir);
  if (record === undefined) {
    if (!quiet) print({ stopped: false, reason: 'no serve.json' });
    return;
  }
  process.kill(record.pid, 'SIGINT');
  const deadline = Date.now() + 5000;
  while (serveRecord(dir) !== undefined && Date.now() < deadline) {
    await new Promise((done) => setTimeout(done, 100));
  }
  if (!quiet) print({ stopped: true, pid: record.pid, serveJsonRemoved: !serveRecord(dir) });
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
    // Long enough for speech.transcribe of a long source (about 3 min for 30 min of speech).
    timeout: 3_600_000,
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
