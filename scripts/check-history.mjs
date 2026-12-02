import { execFileSync } from 'node:child_process';
import { branchIsAllowed, subjectIsAllowed } from './history-rules.mjs';

/*
 * Checks the commits ahead of main and the current branch name against the repo rule: commit
 * scopes and branch names use the area, never a task or ticket id. Exits 1 with the offending
 * commits and the fix; exits 0 on main itself or when nothing is ahead of main.
 */

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

const refExists = (ref) => {
  try {
    git('rev-parse', '--verify', '--quiet', `${ref}^{commit}`);
    return true;
  } catch {
    return false;
  }
};

// In a pull request run the checkout is detached; GITHUB_HEAD_REF holds the branch name.
const branch = process.env.GITHUB_HEAD_REF || git('rev-parse', '--abbrev-ref', 'HEAD');

if (branch === 'main') {
  console.log('history: on main, nothing to check');
  process.exit(0);
}

const base = refExists('origin/main') ? 'origin/main' : 'main';
const mergeBase = git('merge-base', base, 'HEAD');
const log = git('log', '--format=%h%x1f%P%x1f%s', `${mergeBase}..HEAD`);

const badCommits = log
  .split('\n')
  .filter((line) => line !== '')
  .map((line) => {
    const [sha, parents, subject] = line.split('\x1f');
    return { sha, subject, parentCount: parents.split(' ').length };
  })
  .filter(({ subject, parentCount }) => !subjectIsAllowed(subject, parentCount));

const badBranch = !branchIsAllowed(branch);

if (badCommits.length === 0 && !badBranch) {
  console.log(`history: ok (branch ${branch}, commits ahead of ${base} follow the rule)`);
  process.exit(0);
}

if (badCommits.length > 0) {
  console.error(
    'history: these commit subjects are not `<type>(<area>): <description>` with an area scope:',
  );
  for (const { sha, subject } of badCommits) console.error(`${sha} ${subject}`);
  console.error('fix: reword the subject to an area scope such as core, cli or repo');
}
if (badBranch) {
  console.error(`history: branch name "${branch}" contains a ticket id`);
  console.error('fix: rename the branch to name the area, for example feature/run-format-core');
}
process.exit(1);
