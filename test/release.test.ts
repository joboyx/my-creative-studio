import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { makeTempDir, removeTempDir } from './temp-dir.js';

/*
 * Release on merge: ci.yml gates the release on every check job and calls release.yml, which
 * runs scripts/tag-release.sh and scripts/release-notes.mjs. The workflow tests read the files,
 * so a check job that leaves the gate, or a trigger of its own on the release workflow, fails
 * here. The script tests run the scripts in a temp clone of a temp bare origin.
 */

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const readRepo = (path: string) => readFileSync(join(repoRoot, path), 'utf8');

/** Splits the `jobs:` map of a workflow into its job ids and the lines of each job. */
function jobs(workflow: string): Map<string, string[]> {
  const lines = workflow.split(/\r?\n/);
  const result = new Map<string, string[]>();
  let current: string[] | undefined;
  for (const line of lines.slice(lines.indexOf('jobs:') + 1)) {
    const header = /^ {2}([\w-]+):\s*$/.exec(line);
    if (header) {
      current = [];
      result.set(header[1]!, current);
    } else if (/^\S/.test(line)) {
      break;
    } else {
      current?.push(line.trim());
    }
  }
  return result;
}

/**
 * The value of one key of a job, from the trimmed lines of `jobs()`: a one-line value, or the
 * lines of a folded `>-` block joined with spaces. A `${{ }}` wrapper is removed, so both forms
 * of an `if` read the same.
 */
function field(lines: string[], key: string): string | undefined {
  const start = lines.findIndex((line) => line.startsWith(`${key}:`));
  if (start === -1) return undefined;
  let value = lines[start]!.slice(key.length + 1).trim();
  if (value === '>-') {
    const rest = lines.slice(start + 1);
    const end = rest.findIndex((line) => /^[\w-]+:/.test(line));
    value = rest.slice(0, end === -1 ? undefined : end).join(' ');
  }
  return /^\$\{\{ (.*) \}\}$/.exec(value)?.[1] ?? value;
}

/** The lines of the `on:` map of a workflow, without comments: one per trigger with no options. */
function triggersOf(workflow: string): string[] {
  const lines = workflow.split(/\r?\n/);
  const triggers: string[] = [];
  for (const line of lines.slice(lines.indexOf('on:') + 1)) {
    if (/^\S/.test(line)) break;
    const text = line.trim();
    if (text !== '' && !text.startsWith('#')) triggers.push(text);
  }
  return triggers;
}

/** The job ids a job needs, as a list, from `needs: id` or `needs: [a, b]`. */
function needsOf(lines: string[]): string[] {
  const needs = field(lines, 'needs') ?? '';
  return needs
    .replace(/^\[(.*)\]$/, '$1')
    .split(',')
    .map((id) => id.trim());
}

describe('the release workflows', () => {
  const ci = jobs(readRepo('.github/workflows/ci.yml'));
  // Every job that is not the tested-tree proof or the release is a check job.
  const checks = [...ci.keys()].filter(
    (id) => !['tested', 'record-tested-tree', 'release-gate', 'release'].includes(id),
  );

  it('runs every check job unless a green pull request run tested the same files', () => {
    expect(checks).toEqual(['check', 'install']);
    expect(field(ci.get('tested')!, 'if')).toBe("github.event_name == 'push'");
    for (const id of checks) {
      expect(needsOf(ci.get(id)!)).toEqual(['tested']);
      // !cancelled() keeps the checks when `tested` failed or was skipped (pull request,
      // workflow_dispatch), and any proof but 'true' runs them: the proof fails open to testing.
      expect(field(ci.get(id)!, 'if')).toBe(
        "!cancelled() && needs.tested.outputs.proven != 'true'",
      );
    }
  });

  it('records the tested tree only on a pull request run where every check job passed', () => {
    const record = ci.get('record-tested-tree')!;
    expect(needsOf(record)).toEqual(checks);
    // Every check job must have passed. !cancelled() replaces the implicit success(), which
    // stays false after a "Re-run failed jobs" even when the re-run passed, so the proof is
    // also written after a re-run.
    expect(field(record, 'if')).toBe(
      "!cancelled() && github.event_name == 'pull_request' && " +
        checks.map((id) => `needs.${id}.result == 'success'`).join(' && '),
    );
    expect(record).toContain('name: ci-tested-tree-${{ steps.tree.outputs.tree }}');
    expect(ci.get('tested')!.join('\n')).toContain('actions/artifacts?name=ci-tested-tree-${tree}');
  });

  it('gates the release on every check job of ci.yml, on a push to main only', () => {
    const gate = ci.get('release-gate')!;
    expect(needsOf(gate)).toEqual(['tested', ...checks]);
    expect(field(gate, 'if')).toBe(
      "!cancelled() && github.event_name == 'push' && github.ref == 'refs/heads/main' && ( " +
        "(needs.check.result == 'success' && needs.install.result == 'success') || " +
        "(needs.check.result == 'skipped' && needs.install.result == 'skipped' && " +
        "needs.tested.outputs.proven == 'true') )",
    );
  });

  it('waits for no macOS runner before a merge or a release', () => {
    // GitHub often has no free macOS runner, so the macOS checks are in macos.yml, which nothing
    // here needs.
    expect([...ci.values()].flat().filter((line) => line.includes('macos-latest'))).toEqual([]);
    const workflow = readRepo('.github/workflows/macos.yml');
    expect(triggersOf(workflow)).toEqual(['workflow_dispatch:']);
    const macos = jobs(workflow);
    expect(field(macos.get('macos')!, 'runs-on')).toBe('macos-latest');
    expect(macos.get('macos')).toContain('run: npm run check');
  });

  it('calls release.yml after the gate, with the secrets the deploy key push needs', () => {
    const release = ci.get('release')!;
    expect(needsOf(release)).toEqual(['release-gate']);
    // !cancelled(): the checks are skipped on a proven main push, and a skipped job up the needs
    // chain would skip the release with the default success().
    expect(field(release, 'if')).toBe(
      "!cancelled() && needs.release-gate.outputs.current == 'true'",
    );
    expect(release).toEqual(
      expect.arrayContaining(['uses: ./.github/workflows/release.yml', 'secrets: inherit']),
    );
  });

  it('starts release.yml only through workflow_call', () => {
    expect(triggersOf(readRepo('.github/workflows/release.yml'))).toEqual(['workflow_call:']);
  });
});

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) removeTempDir(dir);
});

// A global git config of the machine (signing, hooks, default branch) must not change the result.
function gitEnv(dir: string): NodeJS.ProcessEnv {
  const global = join(dir, 'gitconfig');
  writeFileSync(global, '[user]\n\tname = Test Author\n\temail = author@example.com\n');
  return { ...process.env, GIT_CONFIG_GLOBAL: global, GIT_CONFIG_NOSYSTEM: '1' };
}

/** A temp bare origin and a clone of it at `version`, with the release scripts in place. */
function fixture(version: string) {
  const dir = makeTempDir('mycs-release-');
  dirs.push(dir);
  const env = gitEnv(dir);
  const origin = join(dir, 'origin.git');
  const work = join(dir, 'work');
  const git = (...args: string[]) => {
    const result = spawnSync('git', args, { cwd: work, env, encoding: 'utf8' });
    if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
    return result.stdout.trim();
  };
  spawnSync('git', ['init', '-q', '--bare', origin], { env });
  mkdirSync(join(work, 'scripts'), { recursive: true });
  for (const file of ['tag-release.sh', 'release-notes.mjs', 'history-rules.mjs']) {
    copyFileSync(join(repoRoot, 'scripts', file), join(work, 'scripts', file));
  }
  const name = 'sample-app';
  writeFileSync(join(work, 'package.json'), `${JSON.stringify({ name, version }, null, 2)}\n`);
  const lock = { name, version, lockfileVersion: 3, packages: { '': { name, version } } };
  writeFileSync(join(work, 'package-lock.json'), `${JSON.stringify(lock, null, 2)}\n`);
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-q', '-m', 'feat(core): start the app');
  git('remote', 'add', 'origin', origin);
  git('push', '-q', 'origin', 'main');
  const commit = (subject: string) => git('commit', '-q', '--allow-empty', '-m', subject);
  const versions = () => [
    JSON.parse(readFileSync(join(work, 'package.json'), 'utf8')).version,
    JSON.parse(readFileSync(join(work, 'package-lock.json'), 'utf8')).version,
    JSON.parse(readFileSync(join(work, 'package-lock.json'), 'utf8')).packages[''].version,
  ];
  return { work, env, git, commit, versions };
}

function run(
  command: string,
  args: string[],
  { work, env }: { work: string; env: NodeJS.ProcessEnv },
): SpawnSyncReturns<string> {
  return spawnSync(command, args, { cwd: work, env, encoding: 'utf8' });
}

describe.skipIf(process.platform === 'win32')('scripts/tag-release.sh', () => {
  it('tags the version of package.json when its tag is free, with no commit and no push', () => {
    const repo = fixture('0.1.0');
    const head = repo.git('rev-parse', 'HEAD');

    const result = run('bash', ['scripts/tag-release.sh'], repo);
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('0.1.0\n');
    expect(repo.git('rev-parse', 'HEAD')).toBe(head);
    expect(repo.git('rev-parse', 'v0.1.0^{commit}')).toBe(head);
    expect(repo.git('ls-remote', '--tags', 'origin')).toBe('');
  });

  it('skips a commit that already has a v tag', () => {
    const repo = fixture('0.1.0');
    expect(run('bash', ['scripts/tag-release.sh'], repo).stdout).toBe('0.1.0\n');

    const again = run('bash', ['scripts/tag-release.sh'], repo);
    expect(again.status).toBe(0);
    expect(again.stdout).toBe('');
  });

  it('bumps the patch past every taken tag, also one only on origin, in one release commit', () => {
    const repo = fixture('0.1.0');
    repo.git('tag', 'v0.1.0');
    repo.git('tag', 'v0.1.1');
    repo.git('push', '-q', 'origin', 'v0.1.1');
    repo.git('tag', '-d', 'v0.1.1');
    repo.commit('fix(cli): exit 1 on a missing project');

    const result = run('bash', ['scripts/tag-release.sh'], repo);
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('0.1.2\n');
    expect(repo.git('log', '-1', '--format=%s|%an')).toBe(
      'chore(release): v0.1.2|github-actions[bot]',
    );
    expect(repo.git('show', '--name-only', '--format=', 'HEAD').split('\n')).toEqual([
      'package-lock.json',
      'package.json',
    ]);
    expect(repo.versions()).toEqual(['0.1.2', '0.1.2', '0.1.2']);
    expect(repo.git('rev-parse', 'v0.1.2^{commit}')).toBe(repo.git('rev-parse', 'HEAD'));
  });

  it('skips an incoming release commit, so a release never starts another', () => {
    const repo = fixture('0.1.0');
    repo.commit('chore(release): v0.1.0');

    const result = run('bash', ['scripts/tag-release.sh'], repo);
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('');
    expect(repo.git('tag')).toBe('');
  });

  it('refuses a version that is not X.Y.Z', () => {
    const repo = fixture('0.2.0-beta.1');

    const result = run('bash', ['scripts/tag-release.sh'], repo);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('package.json version "0.2.0-beta.1" is not X.Y.Z');
    expect(repo.git('tag')).toBe('');
  });
});

describe('scripts/release-notes.mjs', () => {
  it('lists the commits since the previous tag by type, without merges and release commits', () => {
    const repo = fixture('0.1.0');
    repo.git('tag', 'v0.1.0');
    repo.git('switch', '-q', '-c', 'feature');
    repo.commit('feat(cli): add the export command');
    repo.commit('docs(repo): explain the export');
    repo.git('switch', '-q', 'main');
    repo.commit('fix(core): keep the lock on a crash');
    repo.git('merge', '-q', '--no-ff', '-m', 'Merge branch feature', 'feature');
    repo.commit('feat(core)!: rename the run folder');
    repo.commit('Update a file');
    repo.commit('chore(release): v0.1.1');
    repo.git('tag', 'v0.1.1');

    const result = run('node', ['scripts/release-notes.mjs', 'v0.1.1'], repo);
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(
      [
        '## Features',
        '',
        '- core: rename the run folder (breaking)',
        '- cli: add the export command',
        '',
        '## Fixes',
        '',
        '- core: keep the lock on a crash',
        '',
        '## Documentation',
        '',
        '- repo: explain the export',
        '',
        '## Other changes',
        '',
        '- Update a file',
        '',
      ].join('\n'),
    );
  });

  it('lists every commit up to the tag for the first release', () => {
    const repo = fixture('0.1.0');
    repo.commit('test(core): cover the lock');
    repo.git('tag', 'v0.1.0');

    const result = run('node', ['scripts/release-notes.mjs', 'v0.1.0'], repo);
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(
      '## Features\n\n- core: start the app\n\n## Tests\n\n- core: cover the lock\n',
    );
    expect(result.stderr).toBe('');
  });
});
