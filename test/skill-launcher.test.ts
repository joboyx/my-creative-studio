import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { makeTempDir, removeTempDir } from './temp-dir.js';

/*
 * The skill launcher skills/my-creative-studio/scripts/mycs installs the dependencies and builds
 * the CLI on its first run and after an update, then runs the bundle. These tests run it in a
 * small copy of the repo layout, with a fake npm that records each call and writes stand-in
 * outputs, so they prove when the launcher installs and builds without a real install.
 */

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const LAUNCHER = join(repoRoot, 'skills', 'my-creative-studio', 'scripts', 'mycs');
const HOUR_AGO = new Date(Date.now() - 3_600_000);
const TWO_HOURS_AGO = new Date(Date.now() - 7_200_000);

// The fake npm: `ci` writes the installed lockfile copy, `run build` writes a bundle that prints
// its arguments as one JSON line and the page. It also prints to stdout, which the launcher must
// keep off its own stdout.
const FAKE_NPM = `#!/bin/sh
echo "$*" >> npm.log
echo "npm says hello on stdout"
case "$1" in
  ci) mkdir -p node_modules && cp package-lock.json node_modules/.package-lock.json ;;
  run) mkdir -p dist/viewer && echo 'console.log(JSON.stringify({ args: process.argv.slice(2) }));' > dist/mycs.mjs && : > dist/viewer/index.html ;;
esac
`;

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) removeTempDir(dir);
});

/**
 * A copy of the repo layout the launcher needs, with every input an hour old, and a bin folder
 * with the running Node and the fake npm.
 */
function fixture(): { root: string; bin: string } {
  const top = makeTempDir('mycs-launcher-');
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
  const launcher = join(root, 'skills', 'my-creative-studio', 'scripts', 'mycs');
  mkdirSync(dirname(launcher), { recursive: true });
  copyFileSync(LAUNCHER, launcher);
  chmodSync(launcher, 0o755);

  const bin = join(top, 'bin');
  mkdirSync(bin);
  symlinkSync(process.execPath, join(bin, 'node'));
  writeFileSync(join(bin, 'npm'), FAKE_NPM);
  chmodSync(join(bin, 'npm'), 0o755);
  return { root, bin };
}

function run(launcher: string, bin: string, args: string[]) {
  const result = spawnSync(launcher, args, {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}`, NVM_DIR: join(bin, 'no-nvm') },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function npmCalls(root: string): string[] {
  const log = join(root, 'npm.log');
  return existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [];
}

function age(root: string, names: string[]): void {
  for (const name of names) utimesSync(join(root, name), TWO_HOURS_AGO, TWO_HOURS_AGO);
}

describe.skipIf(process.platform === 'win32')('the skill launcher scripts/mycs', () => {
  it('installs and builds once on a fresh checkout, through a symlinked skill folder', () => {
    const { root, bin } = fixture();
    const link = join(dirname(root), 'skills-link');
    symlinkSync(join(root, 'skills', 'my-creative-studio'), link);

    const first = run(join(link, 'scripts', 'mycs'), bin, ['doctor', '--json']);
    expect(first.status).toBe(0);
    expect(first.stdout).toBe('{"args":["doctor","--json"]}\n');
    expect(first.stderr).toContain('installing dependencies');
    expect(first.stderr).toContain('building the CLI');
    expect(npmCalls(root)).toEqual(['ci --no-audit --no-fund --loglevel=error', 'run build']);
    expect(existsSync(join(root, '.mycs-setup.lock'))).toBe(false);
  });

  it('does not install or build again when nothing changed', () => {
    const { root, bin } = fixture();
    const launcher = join(root, 'skills', 'my-creative-studio', 'scripts', 'mycs');
    expect(run(launcher, bin, ['--version']).status).toBe(0);

    const second = run(launcher, bin, ['--version']);
    expect(second.status).toBe(0);
    expect(second.stdout).toBe('{"args":["--version"]}\n');
    expect(second.stderr).toBe('');
    expect(npmCalls(root)).toHaveLength(2);
  });

  it('installs and builds again when the lockfile is newer than the install', () => {
    const { root, bin } = fixture();
    const launcher = join(root, 'skills', 'my-creative-studio', 'scripts', 'mycs');
    expect(run(launcher, bin, ['--version']).status).toBe(0);
    age(root, ['node_modules/.package-lock.json', 'dist/mycs.mjs']);
    const now = new Date();
    utimesSync(join(root, 'package-lock.json'), now, now);

    const after = run(launcher, bin, ['--version']);
    expect(after.status).toBe(0);
    expect(after.stdout).toBe('{"args":["--version"]}\n');
    expect(npmCalls(root).slice(2)).toEqual([
      'ci --no-audit --no-fund --loglevel=error',
      'run build',
    ]);
  });

  it('builds again without an install when a source file changed', () => {
    const { root, bin } = fixture();
    const launcher = join(root, 'skills', 'my-creative-studio', 'scripts', 'mycs');
    expect(run(launcher, bin, ['--version']).status).toBe(0);
    age(root, ['dist/mycs.mjs']);
    writeFileSync(join(root, 'src', 'cli', 'main.ts'), 'export const changed = true;\n');

    expect(run(launcher, bin, ['--version']).status).toBe(0);
    expect(npmCalls(root).slice(2)).toEqual(['run build']);
  });
});
