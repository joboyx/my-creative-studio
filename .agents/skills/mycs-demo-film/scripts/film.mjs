#!/usr/bin/env node
/*
 * Makes the demo reel and the README loop. Every step reads the kit and film.json and writes to the
 * work folder, so a step can run again on its own.
 *
 *   node film.mjs <step>... [--kit <folder>] [--out <folder>] [--scenes s4,s5] [--draft [--every 6]]
 */
import { spawn, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const HERE = dirname(realpathSync(fileURLToPath(import.meta.url)));
const REPO = resolve(HERE, '../../../..');
const film = JSON.parse(readFileSync(join(HERE, '../film.json'), 'utf8'));
const USAGE = `usage: node film.mjs <step>... [options]

steps, in the order of a full run:
  doctor    check the programs and the kit
  page      photograph the studio page of this checkout on the demo job
  footage   cut the footage of the match cut
  sound     cut the music, lay the effects, master the mix
  render    render the 3D scenes with Blender (about 40 minutes at full size)
  finish    turn rendered frames into film frames: glow, grain, titles
  sheet     one picture with a frame of every half second, to look at
  encode    write reel.mp4
  hero      write hero.webp
  check     check the two files
  install   copy them to docs/media
  all       every step but install

options:
  --kit <folder>      the kit (default: MYCS_FILM_KIT)
  --out <folder>      the work folder (default: MYCS_FILM_OUT, else a folder in the temp folder)
  --scenes <a,b>      render only these scenes, such as s4,s5
  --draft             render, finish and sheet at half size, into their own folders
  --every <n>         with --draft: only every nth frame (default 6)
`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    kit: { type: 'string' },
    out: { type: 'string' },
    scenes: { type: 'string' },
    draft: { type: 'boolean', default: false },
    every: { type: 'string', default: '6' },
    help: { type: 'boolean', short: 'h', default: false },
  },
});
/**
 * Ends with one line that names the problem and the fix.
 */
function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}
if (values.help || positionals.length === 0) {
  process.stdout.write(USAGE);
  process.exit(values.help ? 0 : 2);
}
const kit = values.kit ?? process.env.MYCS_FILM_KIT;
if (kit === undefined) fail('No kit: pass --kit <folder> or set MYCS_FILM_KIT (references/kit.md)');
const out = resolve(
  values.out ?? process.env.MYCS_FILM_OUT ?? join(tmpdir(), 'mycs-demo-film-out'),
);
mkdirSync(out, { recursive: true });
const env = {
  ...process.env,
  PYTHONDONTWRITEBYTECODE: '1',
  MYCS_FILM_KIT: resolve(kit),
  MYCS_FILM_OUT: out,
};
const mode = values.draft ? 'draft' : 'final';
const every = values.draft ? Number(values.every) : 1;
const reel = join(out, 'reel.mp4');
const hero = join(out, 'hero.webp');

/** Scene -> the frames of its render that the film shows: [first, last). */
const SCENES = {
  s1: [0, 96],
  s2: [0, 96],
  s3t: [0, 48],
  s3a: [48, 96],
  s3b: [0, 24],
  s3c: [0, 96],
  s4: [0, 192],
  s5: [0, 192],
  s6: [0, 96],
  s8: [0, 242],
};

const blender = [
  process.env.BLENDER,
  '/Applications/Blender.app/Contents/MacOS/Blender',
  join(homedir(), 'Applications/Blender.app/Contents/MacOS/Blender'),
  'blender',
].find((path) => path && spawnSync(path, ['--version']).status === 0);

/**
 * Runs a program to its end, shows its output, and stops the film when it fails.
 */
function run(program, args, options = {}) {
  const done = spawnSync(program, args, { env, stdio: 'inherit', ...options });
  if (done.status !== 0) fail(`${program} ${args.slice(0, 4).join(' ')} … failed`);
  return done;
}
const python = (script, ...args) => run('uv', ['run', '--quiet', join(HERE, script), ...args]);
const output = (program, args) => {
  const done = spawnSync(program, args, { encoding: 'utf8', maxBuffer: 1 << 26 });
  return `${done.stdout}${done.stderr}`;
};

const steps = {
  doctor() {
    const problems = [];
    for (const [name, test] of [
      ['uv', ['--version']],
      ['ffmpeg', ['-version']],
      ['ffprobe', ['-version']],
      ['cwebp', ['-version']],
      ['webpmux', ['-version']],
    ]) {
      if (spawnSync(name, test).status !== 0) problems.push(`${name} is not on the PATH`);
    }
    if (blender === undefined) problems.push('Blender was not found; set BLENDER to its program');
    if (!existsSync(join(REPO, 'dist/mycs.mjs'))) problems.push('no build: run npm run setup');
    const job = join(kit, film.job, '.my-creative-studio/events.jsonl');
    const files = ['foot/marsV.mp4', 'tex/talk.png', 'sound/fx/riser.wav', 'typing.json'];
    for (const file of [job, ...[...files, film.talk, film.music].map((name) => join(kit, name))]) {
      if (!existsSync(file)) problems.push(`the kit has no ${file} (references/kit.md)`);
    }
    if (problems.length > 0) fail(problems.join('\n'));
    process.stdout.write('ready\n');
  },

  page: () => run('node', [join(HERE, 'page.mjs'), '--kit', kit, '--out', join(out, 'page')]),
  footage: () => python('footage.py'),
  sound: () => python('sound.py'),

  /** Two Blender processes share the scenes: more do not render faster on one GPU. */
  async render() {
    if (blender === undefined) fail('Blender was not found; set BLENDER to its program');
    if (!existsSync(join(out, 'page/shots.json')))
      fail('no page pictures: run the page step first');
    const names = values.scenes?.split(',') ?? Object.keys(SCENES);
    const unknown = names.filter((name) => SCENES[name] === undefined);
    if (unknown.length > 0)
      fail(`no scene ${unknown.join(', ')}; ${Object.keys(SCENES).join(', ')}`);
    const length = (name) => SCENES[name][1] - SCENES[name][0];
    const queue = names.sort((a, b) => length(b) - length(a));
    const running = new Set();
    const stop = () => running.forEach((child) => child.kill());
    const signals = ['SIGINT', 'SIGTERM'];
    const quit = () => {
      stop();
      process.exit(1);
    };
    for (const signal of signals) process.on(signal, quit);
    const worker = async () => {
      for (let name = queue.shift(); name !== undefined; name = queue.shift()) {
        const range = [...SCENES[name], every].map(String);
        const script = ['-b', '--factory-startup', '-P', join(HERE, 'scenes.py')];
        const child = spawn(blender, [...script, '--', name, mode, ...range], { env });
        running.add(child);
        let log = '';
        for (const stream of [child.stdout, child.stderr])
          stream.on('data', (text) => (log += text));
        await new Promise((done) => child.on('close', done));
        running.delete(child);
        // Blender ends with 0 also when the script fails, so only its last line counts.
        if (!log.includes('DONE')) {
          stop();
          fail(`scene ${name} failed:\n${log.slice(-3000)}`);
        }
        process.stdout.write(`${name} rendered\n`);
      }
    };
    await Promise.all([worker(), worker()]);
    // The next steps wait for a program; with a handler, node would not stop on a signal there.
    for (const signal of signals) process.off(signal, quit);
  },

  finish() {
    rmSync(join(out, `film-${mode}`), { recursive: true, force: true });
    python('finish.py', mode, '0', String(film.frames), String(every));
  },

  sheet() {
    const folder = join(out, `film-${mode}`);
    const frames = readdirSync(folder).filter((name) => Number(name.slice(0, 4)) % 12 === 0);
    if (frames.length === 0) fail(`no film frames in ${folder}: run the finish step first`);
    const pictures = frames.sort().map((name) => `file '${join(folder, name)}'\n`);
    const tile = `scale=480:-1,tile=6x${Math.ceil(frames.length / 6)}`;
    const list = join(out, 'sheet.txt');
    writeFileSync(list, pictures.join(''));
    const input = ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list];
    const sheet = join(out, `sheet-${mode}.jpg`);
    run('ffmpeg', [...input, '-vf', tile, '-frames:v', '1', sheet]);
    process.stdout.write(`${sheet}\n`);
  },

  /** Two passes at the size a README link can stream; the sound is copied as it was mastered. */
  encode() {
    const made = readdirSync(join(out, 'film-final')).length;
    if (made !== film.frames) fail(`${made} of ${film.frames} film frames: run finish again`);
    const colour = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'];
    const filter = 'hqdn3d=3:3:5:5,scale=out_color_matrix=bt709:out_range=tv';
    const video = ['-c:v', 'libx264', '-preset', 'slower', '-b:v', '1620k', '-pix_fmt', 'yuv420p'];
    const input = ['-v', 'error', '-y', '-framerate', '25', '-i', join(out, 'film-final/%04d.jpg')];
    const pass = (n) => ['-pass', String(n), '-passlogfile', join(out, 'pass')];
    const common = ['-vf', filter, ...video, ...colour];
    run('ffmpeg', [...input, ...common, ...pass(1), '-an', '-f', 'null', '-']);
    const limits = ['-maxrate', '6M', '-bufsize', '12M'];
    const sound = ['-i', join(out, 'sound.m4a'), '-map', '0:v', '-map', '1:a', '-c:a', 'copy'];
    const end = ['-movflags', '+faststart', '-shortest', reel];
    run('ffmpeg', [...input, ...sound, ...common, ...limits, ...pass(2), ...end]);
  },

  hero: () => python('hero.py'),

  check() {
    const problems = [];
    const expect = (ok, text) => {
      process.stdout.write(`${ok ? 'ok  ' : 'BAD '} ${text}\n`);
      if (!ok) problems.push(text);
    };
    const probe = JSON.parse(
      output('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', reel]),
    );
    const video = probe.streams.find(({ codec_type: type }) => type === 'video');
    const seconds = Number(probe.format.duration);
    const size = `${video.width}x${video.height} at ${video.r_frame_rate}`;
    expect(size === '1920x1080 at 25/1', `picture ${size}`);
    expect(Math.abs(seconds - film.frames / 25) < 0.1, `length ${seconds.toFixed(2)} s`);
    const megabytes = (file) => statSync(file).size / 1e6;
    expect(megabytes(reel) < 14, `reel.mp4 ${megabytes(reel).toFixed(1)} MB (limit 14)`);
    expect(megabytes(hero) < 2.6, `hero.webp ${megabytes(hero).toFixed(2)} MB (limit 2.6)`);
    const listen = ['-hide_banner', '-nostats', '-i', reel, '-map', '0:a'];
    const summary = output('ffmpeg', [...listen, '-af', 'ebur128=peak=true', '-f', 'null', '-']);
    const [, loudness] = /Integrated loudness:\s+I:\s+(-?[\d.]+)/.exec(summary);
    const [, peak] = /True peak:\s+Peak:\s+(-?[\d.]+)/.exec(summary);
    expect(Math.abs(Number(loudness) + 14) <= 0.5, `loudness ${loudness} LUFS (goal -14)`);
    expect(Number(peak) <= -1, `true peak ${peak} dBTP (limit -1)`);
    const dark = output('ffmpeg', [
      ...['-hide_banner', '-nostats', '-i', reel, '-an', '-vf', 'blackdetect=d=0.4:pix_th=0.06'],
      ...['-f', 'null', '-'],
    ]).match(/black_start:\S+ black_end:\S+/g);
    expect(
      dark === null,
      `no black for 0.4 s or more${dark === null ? '' : `: ${dark.join('; ')}`}`,
    );
    const silent = Object.entries(film.hits)
      .filter(([, strength]) => strength >= 0.6)
      .map(([frame]) => Number(frame))
      .filter((hit) => !film.cues.some(({ frame }) => Math.abs(frame - hit) <= 2));
    expect(
      silent.length === 0,
      `every strong hit has a sound within 2 frames ${silent.join(', ')}`,
    );
    // The numbers on screen are those of the job in the kit.
    const wrap = readFileSync(join(kit, film.job, 'wrap/r1.md'), 'utf8');
    const log = readFileSync(join(kit, film.job, '.my-creative-studio/events.jsonl'), 'utf8');
    const passed = /Checks: (\d+) pass/.exec(wrap)[1];
    const versions = log.split('\n').filter((line) => line.includes('"type":"version.add"')).length;
    const shown = film.titles.find(({ text }) => text.includes('checks passed')).text;
    const real = `${versions} versions.   ${passed} checks passed.   $0 spent.`;
    expect(shown === real, `the numbers on screen are those of the job: ${real}`);
    const note = JSON.stringify(film.note.text);
    const written = log.split('\n').some((l) => l.includes('"note.add"') && l.includes(note));
    expect(written, `the note on screen is a note of the job: ${note}`);
    if (problems.length > 0) fail(`${problems.length} checks failed`);
  },

  install() {
    steps.check();
    for (const file of [reel, hero]) {
      copyFileSync(file, join(REPO, 'docs/media', file.slice(out.length + 1)));
    }
    process.stdout.write('copied to docs/media; look at the README and check its alt text\n');
  },
};

const full = Object.keys(steps).filter((name) => name !== 'install');
const wanted = positionals.flatMap((name) => (name === 'all' ? full : [name]));
const wrong = wanted.filter((name) => steps[name] === undefined);
if (wrong.length > 0) fail(`no step ${wrong.join(', ')}\n\n${USAGE}`);
for (const name of wanted) {
  const start = Date.now();
  await steps[name]();
  process.stdout.write(`${name}: ${((Date.now() - start) / 1000).toFixed(0)} s\n`);
}
