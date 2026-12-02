// Types for scripts/history-rules.mjs, so the TypeScript tests can import it.

/**
 * Tells whether a commit subject follows the repo rule (see history-rules.mjs).
 */
export function subjectIsAllowed(subject: string, parentCount: number): boolean;

/**
 * Tells whether a branch name follows the repo rule (see history-rules.mjs).
 */
export function branchIsAllowed(branch: string): boolean;
