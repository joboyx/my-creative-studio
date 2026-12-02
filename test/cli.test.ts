import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const packageVersion = (
  JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as { version: string }
).version;
const isWindows = process.platform === 'win32';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'mycs-test-')));
  tempDirs.push(dir);
  return dir;
}

function run(command: string, args: string[], env: NodeJS.ProcessEnv = process.env) {
  const result = spawnSync(command, args, { encoding: 'utf8', env });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('bundled CLI', () => {
  const bundle = join(repoRoot, 'dist', 'mycs.mjs');

  it('prints the package version for --version', () => {
    const result = run(process.execPath, [bundle, '--version']);

    expect(result).toMatchObject({ status: 0, stdout: `${packageVersion}\n` });
  });

  it('names the program in --help', () => {
    const result = run(process.execPath, [bundle, '--help']);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Usage: mycs');
  });
});

describe.skipIf(isWindows)('sh launchers (POSIX only; Windows uses the .cmd launchers)', () => {
  it.each(['mycs', 'my-creative-studio'])('%s --version runs the built CLI', (name) => {
    const result = run(join(repoRoot, 'bin', name), ['--version']);

    expect(result).toMatchObject({ status: 0, stdout: `${packageVersion}\n` });
  });

  it('runs the CLI when called through a symlink from another folder', () => {
    const link = join(makeTempDir(), 'mycs');
    symlinkSync(join(repoRoot, 'bin', 'mycs'), link);

    const result = run(link, ['--version']);

    expect(result).toMatchObject({ status: 0, stdout: `${packageVersion}\n` });
  });

  it('says how to build when dist/mycs.mjs is missing', () => {
    const unbuiltRoot = makeTempDir();
    cpSync(join(repoRoot, 'bin'), join(unbuiltRoot, 'bin'), { recursive: true });

    const result = run(join(unbuiltRoot, 'bin', 'mycs'), ['--version']);

    expect(result).toMatchObject({
      status: 1,
      stderr: `my-creative-studio is not built: run npm install && npm run build in ${unbuiltRoot}\n`,
    });
  });

  it.each(['v18.19.0', 'v22.11.0'])('refuses Node %s and names the fix', (oldVersion) => {
    const fakeBin = makeTempDir();
    const fakeNode = join(fakeBin, 'node');
    writeFileSync(fakeNode, `#!/bin/sh\necho ${oldVersion}\n`);
    chmodSync(fakeNode, 0o755);

    const result = run(join(repoRoot, 'bin', 'mycs'), ['--version'], {
      PATH: [fakeBin, '/usr/bin', '/bin'].join(delimiter),
    });

    expect(result).toMatchObject({
      status: 1,
      stderr: `my-creative-studio needs Node 22.12 or later; found ${oldVersion}. Install it from https://nodejs.org or with your package manager.\n`,
    });
  });
});

describe.runIf(isWindows)('Windows launcher', () => {
  it('bin\\mycs.cmd --version runs the built CLI', () => {
    // Node runs .cmd files only through a shell.
    const result = spawnSync('bin\\mycs.cmd', ['--version'], {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: true,
    });

    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe(packageVersion);
  });
});
