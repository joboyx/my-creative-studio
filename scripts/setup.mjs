import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * Makes a contributor checkout (a fresh clone or worktree) ready, or with --check only reports
 * whether it is. It is not `mycs doctor`: that one checks an end user's machine and studio home.
 *
 *   node scripts/setup.mjs            repair the skills link, install, build, get Chromium, report
 *   node scripts/setup.mjs --check    report only; changes nothing
 *   add --json                        print the report as one JSON array on stdout
 *
 * The report goes to stdout; the output of the steps goes to stderr. Exit 0 when every required
 * item is ready, else 1. The bootstrap is safe to run again: it installs only what is missing.
 */

const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const unknown = args.filter((arg) => arg !== '--check' && arg !== '--json');
if (unknown.length > 0) {
  process.stderr.write(
    `unknown option: ${unknown.join(' ')}\nusage: node scripts/setup.mjs [--check] [--json]\n`,
  );
  process.exit(2);
}
const checkOnly = args.includes('--check');
const json = args.includes('--json');

const MIN_NODE = [22, 12];
const SKILLS_LINK = join(root, '.claude', 'skills');
const SKILLS_DIR = join(root, '.agents', 'skills');

const target = installTarget();
const INSTALL = {
  ffmpeg: {
    macos: 'brew install ffmpeg',
    windows: 'winget install --id Gyan.FFmpeg -e',
    debian: 'sudo apt install ffmpeg',
    linux: 'install ffmpeg (it includes ffprobe) with your package manager',
  },
  uv: {
    macos: 'brew install uv',
    windows: 'winget install --id astral-sh.uv -e',
    debian: 'curl -LsSf https://astral.sh/uv/install.sh | sh',
    linux: 'curl -LsSf https://astral.sh/uv/install.sh | sh',
  },
  chromium:
    target === 'debian' || target === 'linux'
      ? 'npx playwright install --with-deps chromium'
      : 'npx playwright install chromium',
};

if (!checkOnly) {
  if (!skillsLinkCheck().ok) linkSkills();
  if (!depsCheck().ok) step('npm ci');
  step('npm run build');
  if (!(await chromiumCheck()).ok) step(INSTALL.chromium);
}

const checks = [
  nodeCheck(),
  skillsLinkCheck(),
  depsCheck(),
  buildCheck(),
  await chromiumCheck(),
  toolCheck('ffmpeg', '-version', INSTALL.ffmpeg[target]),
  toolCheck('ffprobe', '-version', INSTALL.ffmpeg[target]),
  { ...toolCheck('uv', '--version', INSTALL.uv[target]), required: false },
];

if (json) {
  process.stdout.write(
    `${JSON.stringify(checks.map(({ id, ok, required, found, fix }) => ({ id, ok, required, found, fix })))}\n`,
  );
} else {
  for (const check of checks) {
    const mark = check.ok ? '✓' : check.required ? '✗' : '!';
    const optional = check.required ? '' : ' (optional: speech to text)';
    process.stdout.write(`${mark} ${check.id}: ${check.found}${check.ok ? '' : optional}\n`);
    if (!check.ok) process.stdout.write(`    fix: ${check.fix}\n`);
  }
}
process.exitCode = checks.some((check) => check.required && !check.ok) ? 1 : 0;

function nodeCheck() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  const ok = major > MIN_NODE[0] || (major === MIN_NODE[0] && minor >= MIN_NODE[1]);
  return result('node', ok, `v${process.versions.node}`, 'install Node 22.12 or later');
}

/*
 * A Windows checkout without symlink support writes .claude/skills as a text file that holds the
 * link target, so Claude Code finds no repo skills. statSync follows the link.
 */
function skillsLinkCheck() {
  const ok = existsSync(SKILLS_LINK) && statSync(SKILLS_LINK).isDirectory();
  return result(
    'skills-link',
    ok,
    ok ? '.claude/skills resolves to a folder' : '.claude/skills is not a folder',
    'npm run setup (it links .claude/skills to .agents/skills)',
  );
}

/*
 * A symlink on macOS and Linux (the committed form); a directory junction on Windows, which
 * needs no admin rights or developer mode. A junction needs an absolute target.
 */
function linkSkills() {
  if (existsSync(SKILLS_LINK) || isLink(SKILLS_LINK)) rmSync(SKILLS_LINK, { force: true });
  if (process.platform === 'win32') symlinkSync(SKILLS_DIR, SKILLS_LINK, 'junction');
  else symlinkSync(join('..', '.agents', 'skills'), SKILLS_LINK);
  process.stderr.write('linked .claude/skills to .agents/skills\n');
}

function isLink(path) {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

// npm ls exits non-zero when a dependency in package.json is missing or has the wrong version.
function depsCheck() {
  const ok = shell('npm ls --depth=0').status === 0;
  return result(
    'deps',
    ok,
    ok ? 'node_modules matches package.json' : 'missing or wrong versions',
    'npm ci',
  );
}

function buildCheck() {
  const missing = ['dist/mycs.mjs', 'dist/viewer/index.html'].filter(
    (file) => !existsSync(join(root, file)),
  );
  return result(
    'build',
    missing.length === 0,
    missing.length === 0 ? 'dist/ is built' : `missing ${missing.join(', ')}`,
    'npm run build',
  );
}

// The Chromium build that the installed Playwright version needs, in the Playwright cache.
async function chromiumCheck() {
  let path;
  try {
    const { chromium } = await import('@playwright/test');
    path = chromium.executablePath();
  } catch {
    return result('chromium', false, 'not checked: dependencies not installed', 'npm ci');
  }
  const ok = existsSync(path);
  return result(
    'chromium',
    ok,
    ok ? 'Playwright Chromium is installed' : 'Playwright Chromium is not installed',
    INSTALL.chromium,
  );
}

function toolCheck(command, versionFlag, fix) {
  const run = spawnSync(command, [versionFlag], { encoding: 'utf8', timeout: 15_000 });
  const ok = run.status === 0;
  const line = (run.stdout ?? '')
    .split('\n')[0]
    .replace(/ Copyright.*$/, '')
    .trim();
  return result(command, ok, ok ? line : 'not found on PATH', fix);
}

function result(id, ok, found, fix) {
  return { id, ok, required: true, found, fix: ok ? null : fix };
}

// Runs one fixed command line through the shell, so npm.cmd and npx.cmd resolve on Windows.
function shell(command, stdio = 'ignore') {
  return spawnSync(command, { cwd: root, shell: true, stdio, timeout: 600_000 });
}

function step(command) {
  process.stderr.write(`> ${command}\n`);
  const run = shell(command, ['ignore', process.stderr, process.stderr]);
  if (run.status !== 0) {
    process.stderr.write(
      `setup: "${command}" failed (exit ${run.status}); fix it and run npm run setup again\n`,
    );
    process.exit(1);
  }
}

function installTarget() {
  if (process.platform === 'darwin') return 'macos';
  if (process.platform === 'win32') return 'windows';
  const osRelease = existsSync('/etc/os-release') ? readFileSync('/etc/os-release', 'utf8') : '';
  return /^(ID|ID_LIKE)=.*\b(debian|ubuntu)\b/m.test(osRelease) ? 'debian' : 'linux';
}
