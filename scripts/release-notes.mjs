import { execFileSync } from 'node:child_process';
import { COMMIT_TYPES } from './history-rules.mjs';

/*
 * Writes the release notes of a tag to stdout as Markdown: the commit subjects since the previous
 * `v*` tag (all commits for the first release), one section per commit type in the order of
 * COMMIT_TYPES. Merge commits and `chore(release):` commits are left out. A subject that is not a
 * conventional commit goes under "Other changes".
 *
 * Usage: node scripts/release-notes.mjs v<X.Y.Z>
 *
 * .github/workflows/release.yml runs it after scripts/tag-release.sh made the tag in its
 * checkout. Behaviour tests: test/release.test.ts.
 */

const HEADINGS = {
  feat: 'Features',
  fix: 'Fixes',
  docs: 'Documentation',
  style: 'Style',
  refactor: 'Refactoring',
  test: 'Tests',
  chore: 'Chores',
};

const SUBJECT = new RegExp(`^(${COMMIT_TYPES.join('|')})\\(([^()]+)\\)(!?): (.+)$`);

// stderr is captured: a failed git call throws with it, and a first release has no tag to describe.
const git = (...args) =>
  execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const tag = process.argv[2];
if (!tag) {
  console.error('usage: node scripts/release-notes.mjs v<X.Y.Z>');
  process.exit(1);
}

let range = tag;
try {
  range = `${git('describe', '--tags', '--abbrev=0', '--match', 'v*', `${tag}^`)}..${tag}`;
} catch {
  // No earlier v* tag: the first release lists every commit up to the tag.
}

const subjects = git('log', '--no-merges', '--format=%s', range)
  .split('\n')
  .filter((subject) => subject !== '' && !subject.startsWith('chore(release):'));

const groups = new Map([...COMMIT_TYPES, 'other'].map((type) => [type, []]));
for (const subject of subjects) {
  const match = SUBJECT.exec(subject);
  if (!match) {
    groups.get('other').push(`- ${subject}`);
    continue;
  }
  const [, type, scope, breaking, description] = match;
  groups.get(type).push(`- ${scope}: ${description}${breaking ? ' (breaking)' : ''}`);
}

const sections = [...groups]
  .filter(([, lines]) => lines.length > 0)
  .map(([type, lines]) => `## ${HEADINGS[type] ?? 'Other changes'}\n\n${lines.join('\n')}\n`);

process.stdout.write(sections.join('\n'));
