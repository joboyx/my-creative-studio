import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { makeTempDir, removeTempDir } from './temp-dir.js';

/*
 * install.sh, the one-command install of a clone. The tests run it in a small copy of the repo
 * layout with a temp HOME, as the skill launcher tests do: a fake npm records each call and
 * writes a stand-in bundle that prints its arguments, so no real install or build runs. PATH
 * holds only the system tools the scripts use, Node, the fake npm and (when a test wants them)
 * stand-in ffmpeg and ffprobe, so a machine's own ffmpeg cannot hide a missing one.
 */

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const HOUR_AGO = new Date(Date.now() - 3_600_000);

// `run build` writes a bundle that prints its arguments as one JSON line and, for `doctor`,
// exits with FAKE_DOCTOR_EXIT; and the page.
const FAKE_BUNDLE = [
  'const args = process.argv.slice(2);',
  'console.log(JSON.stringify({ args }));',
  "if (args[0] === 'doctor') process.exitCode = Number(process.env.FAKE_DOCTOR_EXIT ?? 0);",
].join(' ');
const FAKE_NPM = `#!/bin/sh
echo "$*" >> npm.log
case "$1" in
  ci) mkdir -p node_modules && cp package-lock.json node_modules/.package-lock.json ;;
  run) mkdir -p dist/viewer && echo "${FAKE_BUNDLE}" > dist/mycs.mjs && : > dist/viewer/index.html ;;
esac
`;

// The system tools install.sh and the launcher run.
const SYSTEM_TOOLS = [
  'bash',
  'sh',
  'uname',
  'dirname',
  'readlink',
  'mkdir',
  'rmdir',
  'ln',
  'cat',
  'find',
  'head',
  'sort',
  'sleep',
  'cp',
];

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) removeTempDir(dir);
});

interface Fixture {
  root: string;
  home: string;
  path: string;
}

/**
 * A copy of the repo layout install.sh needs with every input an hour old, a temp HOME, and a
 * PATH folder with the system tools, Node, the fake npm and, when `ffmpeg` is true, stand-in
 * ffmpeg and ffprobe.
 */
function fixture({ ffmpeg = true } = {}): Fixture {
  const top = makeTempDir('mycs-install-');
  dirs.push(top);
  const root = join(top, 'repo');
  const files: Record<string, string> = {
    'package.json': '{"name":"demo"}\n',
    'package-lock.json': '{"lockfileVersion":3}\n',
    'scripts/build.mjs': '// build\n',
    'src/cli/main.ts': 'export {};\n',
  };
  for (const [name, text] of Object.entries(files)) {
    const file = join(root, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    utimesSync(file, HOUR_AGO, HOUR_AGO);
  }
  for (const name of ['install.sh', 'skills/my-creative-studio/scripts/mycs']) {
    const file = join(root, name);
    mkdirSync(dirname(file), { recursive: true });
    copyFileSync(join(repoRoot, name), file);
    chmodSync(file, 0o755);
  }
  writeFileSync(join(root, 'skills', 'my-creative-studio', 'SKILL.md'), '# skill\n');

  const path = join(top, 'path');
  mkdirSync(path);
  for (const tool of SYSTEM_TOOLS) {
    const found = spawnSync('sh', ['-c', `command -v ${tool}`], { encoding: 'utf8' });
    symlinkSync(found.stdout.trim(), join(path, tool));
  }
  symlinkSync(process.execPath, join(path, 'node'));
  const scripts: Record<string, string> = { npm: FAKE_NPM };
  if (ffmpeg) {
    scripts['ffmpeg'] = '#!/bin/sh\necho ffmpeg\n';
    scripts['ffprobe'] = '#!/bin/sh\necho ffprobe\n';
  }
  for (const [name, text] of Object.entries(scripts)) {
    writeFileSync(join(path, name), text);
    chmodSync(join(path, name), 0o755);
  }
  const home = join(top, 'home');
  mkdirSync(home);
  return { root, home, path };
}

function install(fix: Fixture, args: string[] = [], env: Record<string, string> = {}) {
  const result = spawnSync(join(fix.root, 'install.sh'), args, {
    cwd: fix.home,
    encoding: 'utf8',
    env: { HOME: fix.home, PATH: fix.path, NVM_DIR: join(fix.home, 'no-nvm'), ...env },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function npmCalls(root: string): string[] {
  const log = join(root, 'npm.log');
  return existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [];
}

describe.skipIf(process.platform === 'win32')('install.sh', () => {
  it('builds, links mycs and the skill, and runs mycs doctor through the link', () => {
    const fix = fixture();
    const skills = join(fix.home, '.claude', 'skills');

    const first = install(fix, ['--skills-dir', skills]);

    expect(first.status).toBe(0);
    expect(npmCalls(fix.root)).toEqual(['ci --no-audit --no-fund --loglevel=error', 'run build']);
    const bin = join(fix.home, '.local', 'bin', 'mycs');
    expect(readlinkSync(bin)).toBe(
      join(fix.root, 'skills', 'my-creative-studio', 'scripts', 'mycs'),
    );
    expect(readlinkSync(join(skills, 'my-creative-studio'))).toBe(
      join(fix.root, 'skills', 'my-creative-studio'),
    );
    expect(first.stdout).toContain(`linked ${bin} -> `);
    expect(first.stdout).toContain(`${join(fix.home, '.local', 'bin')} is not on your PATH`);
    expect(first.stdout.trim().split('\n').at(-1)).toBe('{"args":["doctor"]}');
  });

  it('changes nothing on a second run', () => {
    const fix = fixture();
    const bin = join(fix.home, 'bin');
    const skills = join(fix.home, 'skills');
    expect(install(fix, ['--bin-dir', bin, '--skills-dir', skills]).status).toBe(0);
    const linkedAt = lstatSync(join(bin, 'mycs')).mtimeMs;

    const second = install(fix, ['--bin-dir', bin, '--skills-dir', skills], {
      PATH: `${bin}:${fix.path}`,
    });

    expect(second.status).toBe(0);
    expect(npmCalls(fix.root)).toHaveLength(2);
    expect(second.stderr).toBe('');
    expect(second.stdout).toContain(`${join(bin, 'mycs')} already links to `);
    expect(second.stdout).toContain(`${join(skills, 'my-creative-studio')} already links to `);
    expect(second.stdout).not.toContain('not on your PATH');
    expect(lstatSync(join(bin, 'mycs')).mtimeMs).toBe(linkedAt);
    expect(second.stdout.trim().split('\n').at(-1)).toBe('{"args":["doctor"]}');
  });

  it('links the skill only when asked', () => {
    const fix = fixture();

    expect(install(fix).status).toBe(0);

    expect(existsSync(join(fix.home, '.claude'))).toBe(false);
    expect(existsSync(join(fix.home, '.local', 'bin', 'mycs'))).toBe(true);
  });

  it('exits with the exit code of mycs doctor', () => {
    const fix = fixture();

    const result = install(fix, [], { FAKE_DOCTOR_EXIT: '1' });

    expect(result.status).toBe(1);
    expect(result.stdout.trim().split('\n').at(-1)).toBe('{"args":["doctor"]}');
  });

  it('lists every missing tool and a file in the way, and changes nothing', () => {
    const fix = fixture({ ffmpeg: false });
    const bin = join(fix.home, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'mycs'), 'my own mycs\n');

    const result = install(fix, ['--bin-dir', bin]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('needs ffmpeg on PATH');
    expect(result.stderr).toContain('needs ffprobe on PATH');
    expect(result.stderr).toContain(`${join(bin, 'mycs')} already exists and is not a link`);
    expect(result.stderr).toContain('nothing was changed');
    expect(npmCalls(fix.root)).toEqual([]);
    expect(readFileSync(join(bin, 'mycs'), 'utf8')).toBe('my own mycs\n');
  });

  // root can write to any folder, so a read-only folder stops nothing there.
  it.skipIf(process.getuid?.() === 0)(
    'lists a bin folder it cannot write to and a skills folder under a file, and changes nothing',
    () => {
      const fix = fixture();
      const locked = join(fix.home, 'locked');
      mkdirSync(locked);
      chmodSync(locked, 0o555);
      const bin = join(locked, 'bin');
      const notAFolder = join(fix.home, 'notes.txt');
      writeFileSync(notAFolder, 'a file\n');
      const skills = join(notAFolder, 'skills');

      const result = install(fix, ['--bin-dir', bin, '--skills-dir', skills]);
      chmodSync(locked, 0o755);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain(
        `cannot write to ${locked}, so ${join(bin, 'mycs')} cannot be made; pass --bin-dir with a folder you own`,
      );
      expect(result.stderr).toContain(
        `${notAFolder} is not a folder, so ${join(skills, 'my-creative-studio')} cannot be made; pass --skills-dir`,
      );
      expect(result.stderr).toContain('nothing was changed');
      expect(result.stderr).not.toContain('Permission denied');
      expect(npmCalls(fix.root)).toEqual([]);
      expect(existsSync(bin)).toBe(false);
    },
  );

  it('refuses an unknown option with exit 2', () => {
    const fix = fixture();

    const result = install(fix, ['--sudo']);

    expect(result.status).toBe(2);
    expect(result.stderr).toContain('unknown option --sudo');
    expect(npmCalls(fix.root)).toEqual([]);
  });
});
