import {
  type DocState,
  type RunState,
  briefBody,
  currentDeliveries,
  servedPlatforms,
  storyboardBody,
  usdText,
} from '../../../src/core/pure.js';
import { type NowPart, type Parts, fullName, mainFiles } from '../now/parts.js';

/**
 * The plan of a job for the user: the documents it is written in, and the facts around them.
 *
 * @module
 */

/**
 * One finished file of the plan.
 */
export interface PlannedFile {
  /**
   * Its id.
   */
  id: string;
  /**
   * Its plain name.
   */
  name: string;
  /**
   * The planned length in seconds, or null when the plan gives none.
   */
  lengthS: number | null;
  /**
   * How it does.
   */
  part: NowPart;
}

/**
 * What the Plan view shows.
 */
export interface PlanModel {
  /**
   * The brief, then the parts of the job, in the documents they are written in.
   */
  docs: DocState[];
  /**
   * The finished files, when the documents do not list them: a plan whose rows are the files
   * themselves shows them already.
   */
  files: PlannedFile[];
  /**
   * The platforms the job is for.
   */
  platforms: string[];
  /**
   * The budget in words, or null when the page may not show it (a shared copy without costs).
   */
  budget: string | null;
}

/**
 * Reads the plan of a run from its documents, its deliveries and its budget.
 */
export function buildPlan(state: RunState, parts: Pick<Parts, 'files' | 'pieces'>): PlanModel {
  const all = Object.values(state.docs);
  const docs = ['brief', 'storyboard'].flatMap((block) => all.filter((doc) => doc.block === block));
  const briefs = docs.map((doc) => briefBody.safeParse(doc.body));
  const picked = briefs.flatMap((brief) => (brief.success ? (brief.data.platforms ?? []) : []));
  const boards = docs.flatMap((doc) => {
    if (doc.block !== 'storyboard') return [];
    const board = storyboardBody.safeParse(doc.body);
    return board.success ? [board.data] : [];
  });
  const lengths = new Map(
    boards.flatMap(({ deliverables = [] }) => deliverables.map((file) => [file.id, file.length_s])),
  );
  const rows = new Set(boards.flatMap((board) => board.rows.map((row) => row.id)));
  const { budgetUsd } = state;
  return {
    docs,
    files: mainFiles(parts.files)
      .filter((part) => !rows.has(part.id))
      .map((part) => ({
        id: part.id,
        name: fullName(part),
        lengthS: lengths.get(part.id) ?? null,
        part,
      })),
    platforms: [...new Set([...picked, ...currentDeliveries(state).flatMap(servedPlatforms)])],
    budget: budgetUsd === null ? null : budgetUsd === 0 ? 'Free' : `Up to ${usdText(budgetUsd)}`,
  };
}
