import type { RunState } from '../run-state.js';
import type { EventInput } from '../schema/event.js';
import { isLaterStage } from './gate-hold.js';

/**
 * Something to see before the next step.
 *
 * The user follows a job on the studio page, so the agent does not leave a stage from which
 * nothing can be seen there. What counts, since the run entered the stage (`stageShown` of the run
 * state): a document, a take, a version, a delivered file, or an early result (`mycs show`). A tool
 * run or a file with no slot does not. When there is nothing worth showing, the agent says why
 * (`nothing_to_show` of the event), and the page shows the reason.
 *
 * It holds the agent only, and only on the way to a later stage: never the user, the first stage,
 * the same stage again, an earlier one, or the end of the run.
 *
 * @module
 */

/**
 * The answer to a stage change: go on, or a `nothing_shown` refusal that says what to run.
 */
export type ShownDecision = { ok: true } | { ok: false; code: 'nothing_shown'; message: string };

/**
 * Decides whether the agent may leave the current stage (see the module comment). `state` is the
 * run state before the event.
 */
export function checkNothingShown(state: RunState, event: EventInput): ShownDecision {
  if (event.type !== 'stage.enter' || event.by !== 'agent') return { ok: true };
  const { stage, nothing_to_show: reason } = event.data;
  if (state.stage === null || state.stageShown || reason !== undefined) return { ok: true };
  if (!isLaterStage(state, stage)) return { ok: true };
  const step = state.step === null ? '' : ` ("${state.step.name}")`;
  return {
    ok: false,
    code: 'nothing_shown',
    message: [
      `The user can see nothing from ${state.stage}${step} on the studio page yet, so the run cannot enter ${stage}.`,
      `To unblock: show what came out of it, then run the command again: mycs show <asset_id> --title "<what it is>", or mycs show --text "<the result in plain words>". A document (mycs doc put), a take (--slot), a version and a delivered file count too; a tool run or a file with no slot does not.`,
      `With nothing worth showing, give the reason, which the user reads on the page: mycs stage ${stage} --nothing-to-show "<why>".`,
    ].join(' '),
  };
}
