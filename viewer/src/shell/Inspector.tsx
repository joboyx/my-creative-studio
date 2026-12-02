import { Fragment } from 'react';
import {
  type AssetRecord,
  type CheckVerdict,
  DEFAULT_PRESET,
  type RunState,
  usdText,
} from '../../../src/core/pure.js';
import { type StageMark, type Tone, defaultMode, statusText } from '../model/run-view.js';
import type { Selection } from './centre-slot.js';

const VERDICT_TONE: Record<CheckVerdict, Tone> = { pass: 'ok', fail: 'risk', not_run: 'warn' };

function Rows({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="kv">
      {rows.map(([term, value]) => (
        <Fragment key={term}>
          <dt>{term}</dt>
          <dd>{value}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

/**
 * The details pane: the selected item, the selected stage and the run facts. On a phone it is a
 * sheet over the page.
 */
export function Inspector(props: {
  state: RunState;
  mark: StageMark;
  layout: string | null;
  selection: Selection | null;
  assets: readonly AssetRecord[];
  onClose: () => void;
}) {
  const { state, mark, layout, selection } = props;
  const asset =
    selection === null ? undefined : props.assets.find((record) => record.id === selection.asset);
  const checks =
    asset === undefined ? [] : Object.values(state.checks).filter((c) => c.asset === asset.id);
  const mode = defaultMode(mark.stage);
  const promise = state.promise;
  return (
    <aside className="insp" aria-label="Details" data-testid="inspector">
      <div className="ihead">
        <span className="lbl">Details</span>
        <button type="button" className="btn sm closer" onClick={props.onClose}>
          Close
        </button>
      </div>
      {asset !== undefined && (
        <div className="isec">
          <span className="lbl">Selected asset</span>
          <Rows
            rows={[
              ['Id', asset.id],
              ['Type', asset.type],
              ['Made by', asset.made.tool],
              ...(asset.made.model === undefined
                ? []
                : [['Model', asset.made.model] as [string, string]]),
              ['Cost', usdText(asset.cost_usd)],
              ['Status', state.assets[asset.id] ?? 'not in this run'],
            ]}
          />
          {checks.map((check) => (
            <div className="ck" key={check.id}>
              <span>{check.name}</span>
              <span className="chip" data-tone={VERDICT_TONE[check.verdict]}>
                {check.verdict === 'not_run' ? 'not run' : check.verdict}
              </span>
            </div>
          ))}
        </div>
      )}
      <div className="isec">
        <span className="lbl">Stage</span>
        <Rows
          rows={[
            ['Name', `${mark.stage} ${mark.name}`],
            ['State', statusText(mark)],
            ['Gate', mark.gate ?? 'none'],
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
