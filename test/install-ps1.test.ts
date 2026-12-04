import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { SLOW } from './slow.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

/*
 * install.ps1, the one-command install of a clone on Windows. As in the install.sh tests, it runs
 * in a small copy of the repo layout with a temp USERPROFILE: a fake npm records each call and
 * writes a stand-in bundle that prints its arguments, so no real install or build runs. PATH holds
 * only System32, Node, the fake npm and (when a test wants them) stand-in ffmpeg and ffprobe, so
 * a machine's own ffmpeg cannot hide a missing one. Every run passes -NoModifyPath, so the tests
 * never change the user PATH of the machine.
 */

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const HOUR_AGO = new Date(Date.now() - 3_600_000);

// `run build` writes a bundle that prints its arguments as one JSON line and, for `doctor`,
// exits with FAKE_DOCTOR_EXIT; and the page.
const FAKE_BUNDLE = [
  'const args = process.argv.slice(2);',
  'console.log(JSON.stringify({ args }));',
  "if (args[0] === 'doctor') process.exitCode = Number(process.env.FAKE_DOCTOR_EXIT ?? 0);",
].join('\n');
const FAKE_NPM = `import { appendFileSync, copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
appendFileSync('npm.log', args.join(' ') + '\\n');
if (args[0] === 'ci') {
  mkdirSync('node_modules', { recursive: true });
  copyFileSync('package-lock.json', 'node_modules/.package-lock.json');
}
if (args[0] === 'run') {
  mkdirSync('dist/viewer', { recursive: true });
  writeFileSync('dist/mycs.mjs', ${JSON.stringify(FAKE_BUNDLE)});
  writeFileSync('dist/viewer/index.html', '');
}
`;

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
 * A copy of the repo layout install.ps1 needs with every build input an hour old, a temp
 * USERPROFILE, and a PATH value with System32, Node, the fake npm and, when `ffmpeg` is true,
 * stand-in ffmpeg and ffprobe.
 */
function fixture({ ffmpeg = true } = {}): Fixture {
  // The long form of the path (no 8.3 short names such as RUNNER~1), as PowerShell prints it.
  const top = realpathSync.native(makeTempDir('mycs-install-ps1-'));
  dirs.push(top);
  const root = join(top, 'repo');
  const files: Record<string, string> = {
    'package.json': '{"name":"demo"}\n',
    'package-lock.json': '{"lockfileVersion":3}\n',
    'scripts/build.mjs': '// build\n',
    'src/cli/main.ts': 'export {};\n',
    'skills/my-creative-studio/SKILL.md': '# skill\n',
  };
  for (const [name, text] of Object.entries(files)) {
    const file = join(root, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    utimesSync(file, HOUR_AGO, HOUR_AGO);
  }
  for (const name of [
    'install.ps1',
    'skills/my-creative-studio/scripts/mycs',
    'bin/mycs.cmd',
    'bin/my-creative-studio.cmd',
  ]) {
    const file = join(root, name);
    mkdirSync(dirname(file), { recursive: true });
    copyFileSync(join(repoRoot, name), file);
  }

  const fake = join(top, 'fake');
  mkdirSync(fake);
  const scripts: Record<string, string> = {
    'npm.cmd': '@node "%~dp0fake-npm.mjs" %*\r\n',
    'fake-npm.mjs': FAKE_NPM,
  };
  if (ffmpeg) {
    scripts['ffmpeg.cmd'] = '@echo ffmpeg\r\n';
    scripts['ffprobe.cmd'] = '@echo ffprobe\r\n';
  }
  for (const [name, text] of Object.entries(scripts)) writeFileSync(join(fake, name), text);
  const system32 = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32');
  const path = [fake, dirname(process.execPath), system32].join(';');
  const home = join(top, 'home');
  mkdirSync(home);
  return { root, home, path };
}

function install(fix: Fixture, args: string[] = [], env: Record<string, string> = {}) {
  // Windows names the variable Path; a second key that differs only in case would be ambiguous.
  const base = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'path'),
  );
  const powershell = join(
    process.env['SystemRoot'] ?? 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
  const result = spawnSync(
    powershell,
    [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      join(fix.root, 'install.ps1'),
      '-NoModifyPath',
      ...args,
    ],
    {
      cwd: fix.home,
      encoding: 'utf8',
      env: { ...base, USERPROFILE: fix.home, Path: fix.path, ...env },
    },
  );
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function npmCalls(root: string): string[] {
  const log = join(root, 'npm.log');
  return existsSync(log) ? readFileSync(log, 'utf8').trim().split(/\r?\n/) : [];
}

function lastLine(text: string): string | undefined {
  return text.trim().split(/\r?\n/).at(-1);
}

describe.skipIf(process.platform !== 'win32')('install.ps1', () => {
  it(
    'builds, writes mycs.cmd, links the skill, and runs mycs doctor through mycs.cmd',
    SLOW,
    () => {
      const fix = fixture();
      const skills = join(fix.home, '.claude', 'skills');

      const first = install(fix, ['-SkillsDir', skills]);

      expect(first.stderr).toBe('');
      expect(first.status).toBe(0);
      expect(npmCalls(fix.root)).toEqual(['ci --no-audit --no-fund --loglevel=error', 'run build']);
      const bin = join(fix.home, '.local', 'bin');
      expect(readFileSync(join(bin, 'mycs.cmd'), 'utf8')).toContain(
        `call "${join(fix.root, 'bin', 'mycs.cmd')}" %*`,
      );
      const link = join(skills, 'my-creative-studio');
      expect(lstatSync(link).isSymbolicLink()).toBe(true);
      expect(realpathSync.native(link)).toBe(
        realpathSync.native(join(fix.root, 'skills', 'my-creative-studio')),
      );
      expect(first.stdout).toContain(`${bin} is not on your PATH`);
      expect(lastLine(first.stdout)).toBe('{"args":["doctor"]}');
    },
  );

  it('changes nothing on a second run', SLOW, () => {
    const fix = fixture();
    const bin = join(fix.home, 'bin');
    const skills = join(fix.home, 'skills');
    expect(install(fix, ['-BinDir', bin, '-SkillsDir', skills]).status).toBe(0);
    const writtenAt = statSync(join(bin, 'mycs.cmd')).mtimeMs;

    const second = install(fix, ['-BinDir', bin, '-SkillsDir', skills], {
      Path: `${bin};${fix.path}`,
    });

    expect(second.stderr).toBe('');
    expect(second.status).toBe(0);
    expect(npmCalls(fix.root)).toHaveLength(2);
    expect(second.stdout).toContain(`${join(bin, 'mycs.cmd')} already runs `);
    expect(second.stdout).toContain(`${join(skills, 'my-creative-studio')} already links to `);
    expect(second.stdout).not.toContain('not on your PATH');
    expect(statSync(join(bin, 'mycs.cmd')).mtimeMs).toBe(writtenAt);
    expect(lastLine(second.stdout)).toBe('{"args":["doctor"]}');
  });

  it('exits with the exit code of mycs doctor', SLOW, () => {
    const fix = fixture();

    const result = install(fix, [], { FAKE_DOCTOR_EXIT: '1' });

    expect(result.status).toBe(1);
    expect(lastLine(result.stdout)).toBe('{"args":["doctor"]}');
    expect(existsSync(join(fix.home, '.claude'))).toBe(false);
  });

  it('lists every missing tool and a file in the way, and changes nothing', SLOW, () => {
    const fix = fixture({ ffmpeg: false });
    const bin = join(fix.home, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'mycs.cmd'), 'my own mycs\r\n');

    const result = install(fix, ['-BinDir', bin]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('needs ffmpeg on PATH');
    expect(result.stderr).toContain('needs ffprobe on PATH');
    expect(result.stderr).toContain(`${join(bin, 'mycs.cmd')} already exists and is not the one`);
    expect(result.stderr).toContain('nothing was changed');
    expect(npmCalls(fix.root)).toEqual([]);
    expect(readFileSync(join(bin, 'mycs.cmd'), 'utf8')).toBe('my own mycs\r\n');
  });
});
