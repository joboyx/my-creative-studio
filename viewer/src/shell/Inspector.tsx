import {
  type AssetRecord,
  DEFAULT_PRESET,
  type RunState,
  type StudioEvent,
  usdText,
} from '../../../src/core/pure.js';
import { SelectionDetails } from '../centre/Details.js';
import { SHOW_INTERNALS } from '../data/mode.js';
import { ReviewDetails } from '../review/ReviewDetails.js';
import type { ReviewControl } from '../review/useReview.js';
import { type StageMark, defaultMode, stageSummary } from '../model/run-view.js';
import type { Selection } from './centre-slot.js';
import { Rows } from './parts.js';

/**
 * The details pane: the selected item, the selected stage and the run facts. On a phone it is a
 * sheet over the page.
 */
export function Inspector(props: {
  state: RunState;
  events: readonly StudioEvent[];
  mark: StageMark;
  layout: string | null;
  selection: Selection | null;
  assets: readonly AssetRecord[];
  review?: ReviewControl;
  onClose: () => void;
}) {
  const { state, mark, layout } = props;
  const mode = defaultMode(mark.stage);
  const promise = state.promise;
  const summary = stageSummary(mark);
  return (
    <aside className="insp" aria-label="Details" data-testid="inspector">
      <div className="ihead">
        <span className="lbl">Details</span>
        <button type="button" className="btn sm closer" onClick={props.onClose}>
          Close
        </button>
      </div>
      <SelectionDetails
        selection={props.selection}
        state={state}
        events={props.events}
        assets={props.assets}
      />
      {props.review !== undefined && (
        <ReviewDetails
          state={state}
          assets={props.assets}
          review={props.review}
          stage={mark.stage}
        />
      )}
      <div className="isec">
        <span className="lbl">Stage</span>
        <Rows
          rows={[
            ['Name', `${mark.stage} ${mark.name}`],
            ['State', summary.state],
            ['Gate', summary.gates],
            ['Default view', mode === 'media' && layout !== null ? `media · ${layout}` : mode],
          ]}
        />
      </div>
      <div className="isec">
        <span className="lbl">Run</span>
        <Rows
          rows={[
            ['Size', state.size ?? 'unknown'],
            ['Gates', state.gates.preset ?? DEFAULT_PRESET],
            [
              'Promise',
              promise === null
                ? 'not locked'
                : `${promise.model}, ${promise.lengthS} s, ${promise.format}`,
            ],
            // A snapshot without its internals holds no spend: no row, rather than $0.
            ...(SHOW_INTERNALS
              ? [
                  [
                    'Spend',
                    `${usdText(state.spend.settledUsd)} settled · ${usdText(state.spend.reservedUsd)} reserved`,
                  ] as [string, string],
                ]
              : []),
            ['Assets', String(Object.keys(state.assets).length)],
            ['Events', String(state.lastIndex + 1)],
          ]}
        />
        <div className="ck">
          <span>Checks</span>
          <span className="meta num">
            {state.checkCounts.pass} pass · {state.checkCounts.fail} fail ·{' '}
            {state.checkCounts.not_run} not run
          </span>
        </div>
      </div>
    </aside>
  );
}
