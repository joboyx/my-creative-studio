import { describe, expect, it } from 'vitest';
import { branchIsAllowed, subjectIsAllowed } from '../scripts/history-rules.mjs';

describe('commit subject rule', () => {
  it.each([
    'feat(core): add run format',
    'fix(cli): exit 1 on a missing project',
    'docs(repo): explain the gate',
    'style(core): format the schemas',
    'refactor(core): split the projection',
    'test(cli): cover status output',
    'chore(repo): scaffold the CLI',
    'feat(core): handle UTF-8 names',
  ])('allows %s', (subject) => {
    expect(subjectIsAllowed(subject, 1)).toBe(true);
  });

  it.each([
    ['a ticket id as the scope', 'feat(ABC-123): add run format'],
    ['a ticket id beside an area', 'fix(core,XYZ-9): keep the lock'],
    ['a missing scope', 'feat: add run format'],
    ['an unknown type', 'feature(core): add run format'],
    ['no type at all', 'add run format'],
  ])('refuses %s', (_case, subject) => {
    expect(subjectIsAllowed(subject, 1)).toBe(false);
  });

  it("skips a merge commit with git's default subject", () => {
    expect(subjectIsAllowed("Merge branch 'x' into y", 2)).toBe(true);
  });

  it('checks a single-parent commit even when its subject starts with Merge', () => {
    expect(subjectIsAllowed("Merge branch 'x' into y", 1)).toBe(false);
  });

  it('checks a merge commit whose author wrote a ticket id scope', () => {
    expect(subjectIsAllowed('chore(ABC-123): merge main', 2)).toBe(false);
  });
});

describe('branch name rule', () => {
  it('refuses a branch name with a ticket id', () => {
    expect(branchIsAllowed('feature/ABC-123-thing')).toBe(false);
  });

  it('allows a branch name that names the area', () => {
    expect(branchIsAllowed('feature/run-format-core')).toBe(true);
  });
});
