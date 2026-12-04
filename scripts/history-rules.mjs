/*
 * Rules for commit subjects and branch names. The repo will be public, so a scope or a branch
 * name names the area of the change, never a task or ticket id. The rules are pure functions,
 * so the tests call them without git; scripts/check-history.mjs applies them to the history.
 */

/**
 * The commit types a subject may start with. scripts/release-notes.mjs groups the release notes by
 * them, in this order.
 */
export const COMMIT_TYPES = ['feat', 'fix', 'docs', 'style', 'refactor', 'test', 'chore'];

const CONVENTIONAL_SUBJECT = new RegExp(`^(?:${COMMIT_TYPES.join('|')})\\(([^()]+)\\)!?: \\S`);

// An issue-tracker style id, for example ABC-123.
const ISSUE_ID = /[A-Z][A-Z0-9]+-\d+/;

// The subject git (or a code host) writes for a merge commit when the author keeps the default.
const DEFAULT_MERGE_SUBJECT = /^Merge /;

/**
 * Tells whether a commit subject follows the repo rule: `<type>(<scope>): <description>` with a
 * known type and a scope that holds no ticket id. A merge commit that keeps git's default
 * `Merge …` subject is allowed. The description is free text and is not checked.
 *
 * @param {string} subject The first line of the commit message.
 * @param {number} parentCount The number of parents of the commit (more than one is a merge).
 * @returns {boolean} True when the subject is allowed.
 */
export function subjectIsAllowed(subject, parentCount) {
  if (parentCount > 1 && DEFAULT_MERGE_SUBJECT.test(subject)) return true;
  const match = CONVENTIONAL_SUBJECT.exec(subject);
  if (!match) return false;
  return !ISSUE_ID.test(match[1]);
}

/**
 * Tells whether a branch name follows the repo rule: it holds no ticket id.
 *
 * @param {string} branch The branch name, for example `feature/run-format-core`.
 * @returns {boolean} True when the branch name is allowed.
 */
export function branchIsAllowed(branch) {
  return !ISSUE_ID.test(branch);
}
